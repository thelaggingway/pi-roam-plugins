import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, person, refused, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { normalizeBaseUrl, RoamApiClient } from "../clients/http-client.mjs";
import { createMcpDispatcher } from "../clients/piroam-mcp.mjs";
import { ApiKeyManager } from "../contract.ts";
import { SCOPE_PRESETS } from "../scopes.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

type ApiOk<T> = { ok: boolean; data: T };

describe("roam-api v1 HTTP orchestration, security, and MCP client", () => {
	let srv: TestServer;
	let pi: WorkspaceId;

	beforeEach(async () => {
		srv = await testServer({ plugins: [REPO_ROOT] }, context);
		pi = await srv.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			try {
				return await things.pi({}, ctx);
			} finally {
				things.release();
			}
		}, context);
	});

	afterEach(async () => {
		await srv.close(context);
	});

	it("enforces owner-only key management, bearer-only auth, scope isolation, full orchestration E2E, revocation, and MCP tool filtering", async () => {
		const alice = await owner(srv, context);
		const bob = await person(srv, { name: "Bob", in: [pi], role: "editor" }, context);
		const baseUrl = `http://127.0.0.1:${srv.port}/x/roam-api/v1`;

		// 1. Non-owner Bob cannot manage API keys.
		const bobClient = await srv.client(bob, context);
		await bobClient.root(async (ctx) => {
			const mgr = await ctx.get(ApiKeyManager, {});
			try {
				await refused(mgr.create({ name: "Evil", scopes: [...SCOPE_PRESETS["read-only"]] }, ctx));
			} finally {
				mgr.release();
			}
		}, context);

		// 2. Synthesized owner principal WITHOUT a real signIn (like an API key request) cannot manage API keys!
		await srv.host.root(
			async (ctx) => {
				const mgr = await ctx.get(ApiKeyManager, {});
				try {
					await refused(mgr.create({ name: "Escalated", scopes: [...SCOPE_PRESETS.orchestrator] }, ctx));
				} finally {
					mgr.release();
				}
			},
			context,
			{ principal: alice as PiRoamPrincipal },
		);

		// 3. Signed-in owner mints a read-only key and an orchestrator key.
		const aliceClient = await srv.client(alice, context);
		let readOnlyToken = "";
		let orchToken = "";
		let orchKeyId = "";

		await aliceClient.root(async (ctx) => {
			const mgr = await ctx.get(ApiKeyManager, {});
			try {
				const ro = await mgr.create({ name: "Observer", scopes: [...SCOPE_PRESETS["read-only"]] }, ctx);
				assert.match(ro.plaintextToken, /^piroam_[0-9a-f]{12}_[A-Za-z0-9_-]+$/);
				readOnlyToken = ro.plaintextToken;

				const orch = await mgr.create({ name: "Orchestrator", scopes: [...SCOPE_PRESETS.orchestrator] }, ctx);
				assert.match(orch.plaintextToken, /^piroam_[0-9a-f]{12}_[A-Za-z0-9_-]+$/);
				orchToken = orch.plaintextToken;
				orchKeyId = orch.key.id;

				// Plaintext tokens and hashes must NEVER appear in the keys list state.
				const serialized = JSON.stringify(mgr.keys.value);
				assert.ok(!serialized.includes(readOnlyToken));
				assert.ok(!serialized.includes(orchToken));
				assert.equal(mgr.keys.value.length, 2);
			} finally {
				mgr.release();
			}
		}, context);

		// 4. Hardening checks on HTTP routes.
		// Missing token -> 401 + Cache-Control: no-store
		const noAuth = await fetch(`${baseUrl}/capabilities`);
		assert.equal(noAuth.status, 401);
		assert.equal(noAuth.headers.get("cache-control"), "no-store");
		const noAuthJson = (await noAuth.json()) as { error: { code: string } };
		assert.equal(noAuthJson.error.code, "missing_token");

		// Pi sign-in token MUST NOT authenticate v1 API endpoints.
		const piSignInToken = srv.token(alice);
		const piAuthRes = await fetch(`${baseUrl}/capabilities`, {
			headers: { authorization: `Bearer ${piSignInToken}` },
		});
		assert.equal(piAuthRes.status, 401);

		// Query-string credentials -> 400
		const queryCred = await fetch(`${baseUrl}/capabilities?token=${encodeURIComponent(orchToken)}`);
		assert.equal(queryCred.status, 400);

		// Cross-site Fetch Metadata -> 403
		const crossSite = await fetch(`${baseUrl}/capabilities`, {
			headers: {
				authorization: `Bearer ${orchToken}`,
				"sec-fetch-site": "cross-site",
			},
		});
		assert.equal(crossSite.status, 403);

		// 5. Read-only key can read discovery/stats, but is blocked from mutations (403 insufficient_scope).
		const roClient = new RoamApiClient({
			baseUrl: `http://127.0.0.1:${srv.port}`,
			apiKey: readOnlyToken,
		});
		const roCaps = (await roClient.get("/capabilities")) as ApiOk<{ scopes: string[] }>;
		assert.equal(roCaps.ok, true);
		assert.ok(roCaps.data.scopes.includes("catalog:read"));
		assert.ok(!roCaps.data.scopes.includes("threads:create"));

		const roMutRes = await fetch(`${baseUrl}/triage/groups`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${readOnlyToken}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ name: "Blocked" }),
		});
		assert.equal(roMutRes.status, 403);
		const roMutJson = (await roMutRes.json()) as { error: { code: string } };
		assert.equal(roMutJson.error.code, "insufficient_scope");

		// 6. Orchestrator key full E2E: Groups, Labels, Threads, Guardrails, Auto-Continue, Export, Automations, Stats.
		const orchClient = new RoamApiClient({
			baseUrl: `http://127.0.0.1:${srv.port}`,
			apiKey: orchToken,
		});

		const workspaces = (await orchClient.get("/workspaces")) as ApiOk<unknown[]>;
		assert.equal(workspaces.ok, true);
		assert.ok(workspaces.data.length >= 1);

		const machines = (await orchClient.get("/machines")) as ApiOk<unknown[]>;
		assert.equal(machines.ok, true);

		const presets = (await orchClient.get("/presets")) as ApiOk<unknown[]>;
		assert.equal(presets.ok, true);
		assert.ok(Array.isArray(presets.data));
		for (const preset of presets.data as { model: string; modelName: string }[]) {
			assert.equal(typeof preset.model, "string");
			assert.equal(preset.modelName, preset.model, "missing provider falls back to the saved ID");
		}

		const guardPresets = (await orchClient.get("/guardrails/presets")) as ApiOk<unknown[]>;
		assert.equal(guardPresets.ok, true);
		assert.ok(guardPresets.data.length >= 1);

		// Create & rename group
		const grpCreated = (await orchClient.post("/triage/groups", { name: "Backend", color: "#3b82f6" })) as ApiOk<{
			id: string;
		}>;
		assert.equal(grpCreated.ok, true);
		const groupId = grpCreated.data.id;
		assert.ok(groupId.length > 0);

		const grpUpdated = (await orchClient.patch(`/triage/groups/${encodeURIComponent(groupId)}`, {
			name: "Platform",
		})) as ApiOk<unknown>;
		assert.equal(grpUpdated.ok, true);

		const grpList = (await orchClient.get("/triage/groups")) as ApiOk<{ id: string; name: string }[]>;
		assert.ok(grpList.data.some((g) => g.id === groupId && g.name === "Platform"));

		// Create thread with group + labels + guardrails + auto-continue
		const threadCreated = (await orchClient.post("/threads", {
			name: "API Smoke Thread",
			group: groupId,
			labels: ["api-test", "v1"],
			guardrails: { enabled: true, presetId: "read-only", locked: true },
			autoContinue: { enabled: true, maxRetries: 2 },
		})) as ApiOk<{ id: string }>;
		assert.equal(threadCreated.ok, true);
		const threadId = threadCreated.data.id;
		assert.ok(threadId.length > 0);

		// Filter threads by group & label
		const filtered = (await orchClient.get("/threads", {
			query: { group: "Platform", label: "api-test" },
		})) as ApiOk<{ items: { id: string; groupName: string; labels: string[] }[]; total: number }>;
		assert.equal(filtered.ok, true);
		const found = filtered.data.items.find((t) => t.id === threadId);
		assert.ok(found, "Created thread should appear under group=Platform & label=api-test");
		assert.equal(found.groupName, "Platform");
		assert.deepEqual(found.labels.sort(), ["api-test", "v1"]);

		// Inspect, rename, check status, guardrails, auto-continue, export
		const renamed = (await orchClient.patch(`/threads/${encodeURIComponent(threadId)}`, {
			name: "API Renamed",
		})) as ApiOk<unknown>;
		assert.equal(renamed.ok, true);
		const inspected = (await orchClient.get(`/threads/${encodeURIComponent(threadId)}`)) as ApiOk<{
			id: string;
			name: string;
		}>;
		assert.equal(inspected.data.name, "API Renamed");

		const gr = (await orchClient.get(`/threads/${encodeURIComponent(threadId)}/guardrails`)) as ApiOk<{
			policy: { enabled: boolean; presetId: string; locked: boolean };
		}>;
		assert.equal(gr.data.policy.enabled, true);
		assert.equal(gr.data.policy.presetId, "read-only");
		assert.equal(gr.data.policy.locked, true);

		const ac = (await orchClient.get(`/threads/${encodeURIComponent(threadId)}/auto-continue`)) as ApiOk<{
			enabled: boolean;
			maxRetries: number;
		}>;
		assert.equal(ac.data.enabled, true);
		assert.equal(ac.data.maxRetries, 2);

		const mdExport = (await orchClient.get(`/threads/${encodeURIComponent(threadId)}/export`, {
			query: { format: "md" },
		})) as ApiOk<{ format: string; content: string }>;
		assert.equal(mdExport.ok, true);
		assert.equal(mdExport.data.format, "md");
		assert.ok(typeof mdExport.data.content === "string");

		// Triage mutations: labels, pin, settle, snooze
		await orchClient.patch(`/threads/${encodeURIComponent(threadId)}/triage/labels`, {
			add: ["shipped"],
			remove: ["v1"],
		});
		const allLabels = (await orchClient.get("/triage/labels")) as ApiOk<{ label: string; count: number }[]>;
		assert.ok(allLabels.data.some((l) => l.label === "shipped" && l.count >= 1));
		assert.ok(!allLabels.data.some((l) => l.label === "v1"));

		await orchClient.put(`/threads/${encodeURIComponent(threadId)}/triage/pinned`, { pinned: true });
		await orchClient.put(`/threads/${encodeURIComponent(threadId)}/triage/settled`, { settled: true });
		await orchClient.put(`/threads/${encodeURIComponent(threadId)}/triage/snooze`, { until: 0 });

		// Delete group (threads stay intact)
		await orchClient.delete(`/triage/groups/${encodeURIComponent(groupId)}`);
		const afterDel = (await orchClient.get(`/threads/${encodeURIComponent(threadId)}`)) as ApiOk<{ id: string }>;
		assert.equal(afterDel.data.id, threadId);

		// Automations create, list (with dual Sydney + IST), run, runs, delete
		const autoCreated = (await orchClient.post("/automations", {
			name: "API Cron Check",
			prompt: "Check build health.",
			timezone: "Australia/Sydney",
			secondaryTimezone: "Asia/Kolkata",
			schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
		})) as ApiOk<{ id: string }>;
		assert.equal(autoCreated.ok, true);
		const autoId = autoCreated.data.id;

		const autoList = (await orchClient.get("/automations")) as ApiOk<
			{ id: string; nextRunPrimary: string; nextRunSecondary: string }[]
		>;
		assert.ok(
			autoList.data.some((a) => a.id === autoId && a.nextRunPrimary.length > 0 && a.nextRunSecondary.length > 0),
		);

		const autoRun = (await orchClient.post(`/automations/${encodeURIComponent(autoId)}/run`, {})) as ApiOk<{
			status: string;
		}>;
		assert.equal(autoRun.ok, true);
		assert.equal(autoRun.data.status, "launched");

		const autoRuns = (await orchClient.get("/automations/runs")) as ApiOk<{ automationId: string }[]>;
		assert.ok(autoRuns.data.some((r) => r.automationId === autoId));

		await orchClient.delete(`/automations/${encodeURIComponent(autoId)}`);

		// Stats summary
		const statsSum = (await orchClient.get("/stats/summary", { query: { range: "7d" } })) as ApiOk<
			Record<string, unknown>
		>;
		assert.equal(statsSum.ok, true);
		assert.ok("totals" in statsSum.data);

		// 7. Zero-dep stdio MCP server dynamically filters tools by key scopes!
		assert.throws(() => normalizeBaseUrl("http://roam.example.org"), /Refusing to send API key over plaintext HTTP/);
		const roMcp = createMcpDispatcher(roClient);
		const initRes = await roMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
		assert.equal((initRes?.result?.serverInfo as { name: string } | undefined)?.name, "piroam-api");

		const roToolsRes = await roMcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
		const roToolNames = ((roToolsRes?.result?.tools as { name: string }[] | undefined) ?? []).map((t) => t.name);
		assert.ok(roToolNames.includes("piroam_capabilities"));
		assert.ok(roToolNames.includes("piroam_list_threads"));
		assert.ok(!roToolNames.includes("piroam_create_thread"), "Read-only key must not expose write MCP tools");
		assert.ok(!roToolNames.includes("piroam_triage_write"));

		const mcpCapCall = await roMcp({
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: { name: "piroam_capabilities", arguments: {} },
		});
		assert.equal(mcpCapCall?.result?.isError, undefined);
		const capContent = mcpCapCall?.result?.content as { text?: string }[] | undefined;
		assert.ok(String(capContent?.[0]?.text ?? "").includes("catalog:read"));

		// 8. Revoking the orchestrator key immediately invalidates it, and audit log stays secret-free.
		await aliceClient.root(async (ctx) => {
			const mgr = await ctx.get(ApiKeyManager, {});
			try {
				await mgr.revoke({ id: orchKeyId }, ctx);
				const auditJson = JSON.stringify(mgr.audit.value);
				assert.ok(mgr.audit.value.length > 0);
				assert.ok(!auditJson.includes(orchToken), "Audit log must never contain plaintext token");
				assert.ok(!auditJson.includes(readOnlyToken), "Audit log must never contain plaintext token");
			} finally {
				mgr.release();
			}
		}, context);

		const revokedRes = await fetch(`${baseUrl}/capabilities`, {
			headers: { authorization: `Bearer ${orchToken}` },
		});
		assert.equal(revokedRes.status, 401);
		const revokedJson = (await revokedRes.json()) as { error: { code: string } };
		assert.equal(revokedJson.error.code, "revoked_token");
	});
});
