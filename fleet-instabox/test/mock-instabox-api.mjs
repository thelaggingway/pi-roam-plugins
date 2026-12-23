// Strict InstaBox OpenAPI v1 mock server for automated testing and Playwright Firefox E2E.
// Enforces real live OpenAPI schemas (`https://api.instabox.sh/v1/openapi.json`):
// - `POST /v1/machines`: rejects legacy `template`/`autoSuspendSeconds`, requires `Idempotency-Key`, returns HTTP 202
//   top-level operation (`state: "queued" -> "succeeded"` on `GET /v1/operations/{id}`).
// - `POST /v1/machines/{id}/suspend|resume|start`: require `Idempotency-Key`, return HTTP 202 top-level operation.
// - `DELETE /v1/machines/{id}`: requires `X-Confirm-Delete` + `Idempotency-Key`, returns HTTP 202 async operation
//   (`state: "queued" -> "succeeded"` when polled via `GET /v1/operations/{id}`; only marks deleted once succeeded!).
// - `POST /v1/machines/{id}/ssh-tokens`: returns `backgroundActive`, `hostKeyFingerprint`, `expiresAt`.
// - `GET /v1/machines/{id}/connection-info`: returns `hostTrust` (`{ type, publicKey, principals }`).
// - Supports both `X-API-Key` and `Authorization: Bearer <token>` (plus optional 401 refresh simulation).

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

/** Default mock SSH CA public key returned in `connection-info.hostTrust`. */
const DEFAULT_MOCK_HOST_TRUST = {
	type: "cert-authority",
	publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockInstaboxCAKeyForTestsOnly000000000000",
	principals: ["instabox.local"],
};

/**
 * Starts a local HTTP mock InstaBox API server on an ephemeral (or specified) port.
 */
export async function startMockInstaboxApi(options = {}) {
	const expectedApiKey = options.expectedApiKey ?? "";
	let expectedBearerToken = options.expectedBearerToken ?? "";
	let rejectBearerOnce = options.rejectBearerOnce ?? "";
	let resumeDelayMs = options.resumeDelayMs ?? 0;
	let initialProvisionState = options.initialProvisionState ?? "running";
	let forceBackgroundActive = options.forceBackgroundActive;
	let omitHostTrust = options.omitHostTrust ?? false;

	/** @type {Map<string, any>} */
	const machines = new Map();
	/** @type {Map<string, any>} */
	const operations = new Map();
	/** @type {Map<string, any>} */
	const idempotencyOps = new Map();
	/** @type {Map<string, Set<string>>} */
	const activeLeases = new Map();

	const counters = {
		provisionCount: 0,
		getCount: 0,
		listCount: 0,
		resumeCount: 0,
		startCount: 0,
		suspendCount: 0,
		deleteCount: 0,
		deleteOpsPolled: 0,
		operationPolls: 0,
		sshTokenCalls: 0,
		connectionInfoCalls: 0,
		leasePutCalls: 0,
		leaseDeleteCalls: 0,
		unauthorized401Count: 0,
		lastDeleteConfirmHeader: "",
		lastDeleteIdempotencyKey: "",
		lastApiKeySeen: "",
		lastBearerSeen: "",
		lastProvisionBody: null,
		lastSshTokenBody: null,
	};

	let seq = 0;

	/** Seeds an existing sandbox directly (e.g., for testing attach of a paused or stopped box). */
	function seedMachine(machine) {
		const id = machine.id ?? `sbx_${++seq}`;
		const templateId = machine.templateId ?? machine.template ?? "agent-browser";
		const snapshotId = machine.snapshotId ?? "";
		const record = {
			id,
			name: machine.name ?? id,
			state: machine.state ?? "suspended",
			desiredState: machine.state ?? "suspended",
			templateId,
			template: { id: templateId },
			...(snapshotId ? { snapshot: { id: snapshotId }, snapshotId } : {}),
			autoSuspendAfterSeconds: machine.autoSuspendAfterSeconds ?? machine.autoSuspendSeconds ?? 600,
			sshHost: machine.sshHost ?? "127.0.0.1",
			sshPort: machine.sshPort ?? 2222,
			deleted: false,
		};
		machines.set(id, record);
		return record;
	}

	function createAsyncOp(type, machineId, onComplete) {
		const id = `op_${++seq}_${randomBytes(3).toString("hex")}`;
		const now = new Date().toISOString();
		const op = {
			id,
			operationId: id,
			machineId,
			type,
			state: "queued",
			error: null,
			createdAt: now,
			updatedAt: now,
			_polls: 0,
			_onComplete: onComplete,
		};
		operations.set(id, op);
		return op;
	}

	function serializeOp(op) {
		const m = machines.get(op.machineId);
		return {
			id: op.id,
			operationId: op.id,
			machineId: op.machineId,
			type: op.type,
			state: op.state,
			error: op.error,
			createdAt: op.createdAt,
			updatedAt: op.updatedAt,
			...(op.state === "succeeded" && m && !m.deleted ? { machine: m } : {}),
		};
	}

	function readJsonBody(req) {
		return new Promise((resolve, reject) => {
			const chunks = [];
			req.on("data", (c) => chunks.push(c));
			req.on("end", () => {
				if (chunks.length === 0) return resolve({});
				try {
					resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
				} catch (err) {
					reject(err);
				}
			});
			req.on("error", reject);
		});
	}

	function sendJson(res, status, payload) {
		const body = JSON.stringify(payload);
		res.writeHead(status, {
			"Content-Type": "application/json",
			"Content-Length": Buffer.byteLength(body),
		});
		res.end(body);
	}

	function requireIdempotencyKey(req, res) {
		const key = String(req.headers["idempotency-key"] ?? "");
		if (!key) {
			sendJson(res, 400, {
				error: { code: "missing_idempotency_key", message: "Idempotency-Key header is required" },
			});
			return undefined;
		}
		return key;
	}

	const server = createServer(async (req, res) => {
		try {
			const method = req.method ?? "GET";
			const url = new URL(req.url ?? "/", "http://127.0.0.1");
			const path = url.pathname;
			const apiKey = String(req.headers["x-api-key"] ?? "");
			const authHeader = String(req.headers.authorization ?? "");
			const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
			const bearer = bearerMatch ? bearerMatch[1].trim() : "";

			if (apiKey) counters.lastApiKeySeen = apiKey;
			if (bearer) counters.lastBearerSeen = bearer;

			// Auth enforcement (supports X-API-Key and Authorization: Bearer, plus simulated 401 refresh).
			if (rejectBearerOnce && bearer === rejectBearerOnce) {
				counters.unauthorized401Count++;
				return sendJson(res, 401, { error: { code: "token_expired", message: "CLI access token expired" } });
			}
			if (expectedApiKey && apiKey !== expectedApiKey) {
				counters.unauthorized401Count++;
				return sendJson(res, 401, { error: { code: "unauthorized", message: "Invalid X-API-Key" } });
			}
			if (expectedBearerToken && bearer !== expectedBearerToken) {
				counters.unauthorized401Count++;
				return sendJson(res, 401, {
					error: { code: "unauthorized", message: "Invalid Authorization Bearer token" },
				});
			}

			// Test control endpoint for CLI E2E scripts to inspect counters.
			if (method === "GET" && path === "/__stats") {
				return sendJson(res, 200, {
					counters,
					machines: [...machines.values()],
					activeLeases: Object.fromEntries([...activeLeases.entries()].map(([k, v]) => [k, [...v]])),
				});
			}

			// POST /v1/machines — strictly enforce `templateId` and `autoSuspendAfterSeconds`!
			if (method === "POST" && path === "/v1/machines") {
				const idemKey = requireIdempotencyKey(req, res);
				if (!idemKey) return;
				const cacheKey = `POST:/v1/machines:${idemKey}`;
				if (idempotencyOps.has(cacheKey)) {
					return sendJson(res, 202, serializeOp(idempotencyOps.get(cacheKey)));
				}
				const body = await readJsonBody(req);
				if ("template" in body) {
					return sendJson(res, 400, {
						error: { code: "invalid_field", message: "OpenAPI violation: use templateId, not template" },
					});
				}
				if ("autoSuspendSeconds" in body) {
					return sendJson(res, 400, {
						error: {
							code: "invalid_field",
							message: "OpenAPI violation: use autoSuspendAfterSeconds, not autoSuspendSeconds",
						},
					});
				}
				if ("memoryMib" in body || "mem_mib" in body) {
					return sendJson(res, 400, {
						error: { code: "invalid_field", message: "OpenAPI violation: use memMiB" },
					});
				}
				counters.provisionCount++;
				counters.lastProvisionBody = body;
				const id = `sbx_${++seq}_${randomBytes(3).toString("hex")}`;
				const record = seedMachine({
					id,
					name: body.name || id,
					state: "creating",
					templateId: body.templateId || "agent-browser",
					snapshotId: body.snapshotId || "",
					autoSuspendAfterSeconds: body.autoSuspendAfterSeconds ?? 600,
				});
				if (body.vcpus !== undefined) record.vcpus = body.vcpus;
				if (body.memMiB !== undefined) record.memMiB = body.memMiB;
				const op = createAsyncOp("create", id, () => {
					record.state = initialProvisionState;
					record.desiredState = initialProvisionState;
				});
				idempotencyOps.set(cacheKey, op);
				return sendJson(res, 202, serializeOp(op));
			}

			// GET /v1/machines
			if (method === "GET" && path === "/v1/machines") {
				counters.listCount++;
				return sendJson(res, 200, {
					machines: [...machines.values()].filter((m) => !m.deleted),
					nextCursor: null,
				});
			}

			// GET /v1/operations/:id — top-level Operation with `state: queued -> succeeded`
			const opMatch = /^\/v1\/operations\/([^/]+)$/.exec(path);
			if (method === "GET" && opMatch) {
				const op = operations.get(decodeURIComponent(opMatch[1]));
				if (!op) return sendJson(res, 404, { error: { code: "not_found", message: "Operation not found" } });
				counters.operationPolls++;
				op._polls++;
				if (op.type === "delete") counters.deleteOpsPolled++;
				if (op.state === "queued") {
					op.state = "running";
					op.updatedAt = new Date().toISOString();
				} else if (op.state === "running") {
					if (op._onComplete) await op._onComplete();
					op.state = "succeeded";
					op.updatedAt = new Date().toISOString();
				}
				return sendJson(res, 200, serializeOp(op));
			}

			// GET /v1/machines/:id/connection-info
			const connInfoMatch = /^\/v1\/machines\/([^/]+)\/connection-info$/.exec(path);
			if (method === "GET" && connInfoMatch) {
				const m = machines.get(decodeURIComponent(connInfoMatch[1]));
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				counters.connectionInfoCalls++;
				return sendJson(res, 200, {
					machineId: m.id,
					transport: "ssh",
					host: m.sshHost,
					port: m.sshPort,
					username: "instabox",
					...(omitHostTrust ? {} : { hostTrust: DEFAULT_MOCK_HOST_TRUST }),
					capabilities: ["ssh"],
				});
			}

			// GET /v1/machines/:id
			const getMatch = /^\/v1\/machines\/([^/]+)$/.exec(path);
			if (method === "GET" && getMatch) {
				counters.getCount++;
				const m = machines.get(decodeURIComponent(getMatch[1]));
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				return sendJson(res, 200, m);
			}

			// POST /v1/machines/:id/suspend — requires Idempotency-Key, returns 202 async op
			const suspendMatch = /^\/v1\/machines\/([^/]+)\/suspend$/.exec(path);
			if (method === "POST" && suspendMatch) {
				const idemKey = requireIdempotencyKey(req, res);
				if (!idemKey) return;
				const id = decodeURIComponent(suspendMatch[1]);
				const m = machines.get(id);
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				const cacheKey = `POST:${path}:${idemKey}`;
				if (idempotencyOps.has(cacheKey)) {
					return sendJson(res, 202, serializeOp(idempotencyOps.get(cacheKey)));
				}
				counters.suspendCount++;
				m.state = "suspending";
				const op = createAsyncOp("suspend", id, () => {
					m.state = "suspended";
					m.desiredState = "suspended";
				});
				idempotencyOps.set(cacheKey, op);
				return sendJson(res, 202, serializeOp(op));
			}

			// POST /v1/machines/:id/resume — requires Idempotency-Key, returns 202 async op
			const resumeMatch = /^\/v1\/machines\/([^/]+)\/resume$/.exec(path);
			if (method === "POST" && resumeMatch) {
				const idemKey = requireIdempotencyKey(req, res);
				if (!idemKey) return;
				const id = decodeURIComponent(resumeMatch[1]);
				const m = machines.get(id);
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				const cacheKey = `POST:${path}:${idemKey}`;
				if (idempotencyOps.has(cacheKey)) {
					return sendJson(res, 202, serializeOp(idempotencyOps.get(cacheKey)));
				}
				counters.resumeCount++;
				if (resumeDelayMs > 0) {
					await new Promise((r) => setTimeout(r, resumeDelayMs));
				}
				m.state = "resuming";
				const op = createAsyncOp("resume", id, () => {
					m.state = "running";
					m.desiredState = "running";
				});
				idempotencyOps.set(cacheKey, op);
				return sendJson(res, 202, serializeOp(op));
			}

			// POST /v1/machines/:id/start — requires Idempotency-Key, returns 202 async op (for `stopped` boxes!)
			const startMatch = /^\/v1\/machines\/([^/]+)\/start$/.exec(path);
			if (method === "POST" && startMatch) {
				const idemKey = requireIdempotencyKey(req, res);
				if (!idemKey) return;
				const id = decodeURIComponent(startMatch[1]);
				const m = machines.get(id);
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				const cacheKey = `POST:${path}:${idemKey}`;
				if (idempotencyOps.has(cacheKey)) {
					return sendJson(res, 202, serializeOp(idempotencyOps.get(cacheKey)));
				}
				counters.startCount++;
				if (resumeDelayMs > 0) {
					await new Promise((r) => setTimeout(r, resumeDelayMs));
				}
				m.state = "starting";
				const op = createAsyncOp("start", id, () => {
					m.state = "running";
					m.desiredState = "running";
				});
				idempotencyOps.set(cacheKey, op);
				return sendJson(res, 202, serializeOp(op));
			}

			// POST /v1/machines/:id/ssh-tokens
			const tokenMatch = /^\/v1\/machines\/([^/]+)\/ssh-tokens$/.exec(path);
			if (method === "POST" && tokenMatch) {
				const m = machines.get(decodeURIComponent(tokenMatch[1]));
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				const body = await readJsonBody(req);
				counters.sshTokenCalls++;
				counters.lastSshTokenBody = body;
				const token = `ibssh_${randomBytes(12).toString("hex")}`;
				const ttlSeconds = typeof body.ttlSeconds === "number" ? body.ttlSeconds : 3600;
				const bgRequested = body.background === true;
				const backgroundActive =
					forceBackgroundActive !== undefined ? forceBackgroundActive : bgRequested && m.state === "running";
				return sendJson(res, 201, {
					id: `tok_${++seq}`,
					name: body.name || "fleet-instabox",
					machineId: m.id,
					host: m.sshHost,
					port: m.sshPort,
					token,
					command: `ssh ${token}@${m.sshHost}`,
					hostKeyFingerprint: "SHA256:MockInstaboxFingerprint",
					expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
					background: bgRequested,
					backgroundActive,
				});
			}

			// PUT/DELETE /v1/machines/:id/activity-leases/:leaseID
			const leaseMatch = /^\/v1\/machines\/([^/]+)\/activity-leases\/([^/]+)$/.exec(path);
			if (leaseMatch) {
				const id = decodeURIComponent(leaseMatch[1]);
				const taskId = decodeURIComponent(leaseMatch[2]);
				const m = machines.get(id);
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				let set = activeLeases.get(id);
				if (!set) {
					set = new Set();
					activeLeases.set(id, set);
				}
				if (method === "PUT") {
					const body = await readJsonBody(req);
					const ttl = typeof body.ttlSeconds === "number" ? body.ttlSeconds : 300;
					counters.leasePutCalls++;
					set.add(taskId);
					return sendJson(res, 200, {
						id: taskId,
						machineId: id,
						expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
					});
				}
				if (method === "DELETE") {
					counters.leaseDeleteCalls++;
					set.delete(taskId);
					return sendJson(res, 200, { id: taskId, machineId: id, active: false });
				}
			}

			// DELETE /v1/machines/:id — requires X-Confirm-Delete + Idempotency-Key, returns HTTP 202 async op!
			if (method === "DELETE" && getMatch) {
				const id = decodeURIComponent(getMatch[1]);
				const m = machines.get(id);
				if (!m || m.deleted)
					return sendJson(res, 404, { error: { code: "not_found", message: "Machine not found" } });
				const confirm = String(req.headers["x-confirm-delete"] ?? "");
				const idemKey = requireIdempotencyKey(req, res);
				if (!idemKey) return;
				if (confirm !== id) {
					return sendJson(res, 400, {
						error: {
							code: "missing_confirm_delete",
							message: "X-Confirm-Delete must match immutable machine ID",
						},
					});
				}
				const cacheKey = `DELETE:${path}:${idemKey}`;
				if (idempotencyOps.has(cacheKey)) {
					return sendJson(res, 202, serializeOp(idempotencyOps.get(cacheKey)));
				}
				counters.lastDeleteConfirmHeader = confirm;
				counters.lastDeleteIdempotencyKey = idemKey;
				m.state = "deleting";
				const op = createAsyncOp("delete", id, () => {
					counters.deleteCount++;
					m.deleted = true;
					m.state = "deleted";
				});
				idempotencyOps.set(cacheKey, op);
				return sendJson(res, 202, serializeOp(op));
			}

			return sendJson(res, 404, { error: { code: "not_found", message: `Unhandled ${method} ${path}` } });
		} catch (error) {
			sendJson(res, 500, {
				error: { code: "internal", message: error instanceof Error ? error.message : String(error) },
			});
		}
	});

	await new Promise((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
	const addr = server.address();
	const port = typeof addr === "object" && addr ? addr.port : 0;
	const baseUrl = `http://127.0.0.1:${port}`;

	return {
		baseUrl,
		port,
		counters,
		machines,
		activeLeases,
		seedMachine,
		setResumeDelayMs(ms) {
			resumeDelayMs = ms;
		},
		setInitialProvisionState(state) {
			initialProvisionState = state;
		},
		setExpectedBearerToken(token) {
			expectedBearerToken = token;
		},
		setRejectBearerOnce(token) {
			rejectBearerOnce = token;
		},
		setForceBackgroundActive(val) {
			forceBackgroundActive = val;
		},
		setOmitHostTrust(val) {
			omitHostTrust = val;
		},
		async close() {
			await new Promise((resolve) => server.close(resolve));
		},
	};
}
