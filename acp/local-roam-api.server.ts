// Per-turn / per-grant `0600` local Unix-domain HTTP bridge for zero-key `roam` CLI calls
// inside owner-approved `Local tools` ACP sessions on this host.
// - Listens strictly on a `0600` Unix socket inside a `0700` temp directory (no TCP port, no API key).
// - Runs the caller's live `check()` gate on EVERY incoming request so revoked grants or changed
//   sharing state fail closed immediately with HTTP 403.

import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_BODY_BYTES = 512 * 1024;
const API_PREFIX = "/x/roam-api/v1";

export type LocalRoamDispatchArgs = {
	readonly method: string;
	readonly subPath: string;
	readonly query: { readonly k: string; readonly v: string }[];
	readonly body?: string;
};

export type LocalRoamDispatchResult = {
	readonly status: number;
	readonly contentType: string;
	readonly body: string;
	readonly requestId: string;
};

function writeJson(res: http.ServerResponse, status: number, code: string, message: string): void {
	const body = JSON.stringify({ ok: false, error: { code, message } });
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"content-length": Buffer.byteLength(body),
	});
	res.end(body);
}

export async function openLocalRoamApi(options: {
	readonly check: () => void;
	readonly dispatch: (req: LocalRoamDispatchArgs) => Promise<LocalRoamDispatchResult>;
}): Promise<{ readonly socketPath: string; readonly close: () => void }> {
	const dir = mkdtempSync(join(tmpdir(), "roam-api-local-"));
	chmodSync(dir, 0o700);
	const socketPath = join(dir, "roam.sock");
	const sockets = new Set<Socket>();
	let closed = false;

	const server = http.createServer((req, res) => {
		if (closed) {
			writeJson(res, 503, "closed", "Local roam bridge closed.");
			return;
		}
		try {
			options.check();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Local tools approval revoked.";
			writeJson(res, 403, "local_revoked", msg);
			return;
		}

		const method = (req.method || "GET").toUpperCase();
		if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
			writeJson(res, 405, "method_not_allowed", `Unsupported method: ${method}`);
			return;
		}

		let parsed: URL;
		try {
			parsed = new URL(req.url || "/", "http://localhost");
		} catch {
			writeJson(res, 400, "invalid_url", "Malformed request path.");
			return;
		}

		let subPath = parsed.pathname;
		if (subPath === API_PREFIX) {
			subPath = "/";
		} else if (subPath.startsWith(`${API_PREFIX}/`)) {
			subPath = subPath.slice(API_PREFIX.length);
		} else {
			writeJson(res, 404, "not_found", `Expected path under ${API_PREFIX}/`);
			return;
		}

		const query: { k: string; v: string }[] = [];
		for (const [k, v] of parsed.searchParams.entries()) {
			query.push({ k, v });
		}

		const chunks: Buffer[] = [];
		let totalBytes = 0;
		let aborted = false;

		req.on("data", (chunk: Buffer) => {
			totalBytes += chunk.length;
			if (totalBytes > MAX_BODY_BYTES) {
				aborted = true;
				writeJson(res, 413, "payload_too_large", "Request body exceeds 512 KiB limit.");
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});

		req.on("error", () => {
			aborted = true;
		});

		req.on("end", () => {
			if (aborted || closed) return;
			try {
				options.check();
			} catch (err) {
				const msg = err instanceof Error ? err.message : "Local tools approval revoked.";
				writeJson(res, 403, "local_revoked", msg);
				return;
			}
			const rawBody = chunks.length > 0 ? Buffer.concat(chunks).toString("utf8") : undefined;
			void options
				.dispatch({
					method,
					subPath,
					query,
					...(rawBody !== undefined ? { body: rawBody } : {}),
				})
				.then((reply) => {
					if (res.writableEnded) return;
					res.writeHead(reply.status, {
						"content-type": reply.contentType || "application/json; charset=utf-8",
						"cache-control": "no-store",
						"x-request-id": reply.requestId,
						"content-length": Buffer.byteLength(reply.body),
					});
					res.end(reply.body);
				})
				.catch((err) => {
					if (res.writableEnded) return;
					const msg = err instanceof Error ? err.message : "Local roam dispatch failed.";
					writeJson(res, 500, "local_dispatch_failed", msg);
				});
		});
	});

	server.on("connection", (sock) => {
		sockets.add(sock);
		sock.on("close", () => sockets.delete(sock));
	});

	const close = () => {
		if (closed) return;
		closed = true;
		for (const sock of sockets) sock.destroy();
		sockets.clear();
		try {
			server.close();
		} catch {
			// Ignore close races.
		}
		try {
			rmSync(dir, { recursive: true, force: true });
		} catch {
			// Ignore cleanup races.
		}
	};

	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(socketPath, () => {
				server.off("error", reject);
				resolve();
			});
		});
		chmodSync(socketPath, 0o600);
		return { socketPath, close };
	} catch (err) {
		close();
		throw err;
	}
}
