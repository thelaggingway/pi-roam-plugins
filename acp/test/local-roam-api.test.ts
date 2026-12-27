import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { RoamApiClient, RoamApiError } from "../../roam-api/clients/http-client.mjs";
import { RoamLocalBridge } from "../../roam-api/local-bridge.server.ts";
import { ALL_API_SCOPES } from "../../roam-api/scopes.ts";
import { openLocalRoamApi } from "../local-roam-api.server.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

describe("zero-key local Unix-socket roam-api bridge for Local tools ACP sessions", () => {
	it("enforces 0700/0600 permissions, forwards requests without an API key, honors live revocation, and cleans up on close", async (t) => {
		let active = true;
		const seen: Array<{ method: string; subPath: string; query: unknown; body?: string }> = [];

		const bridge = await openLocalRoamApi({
			check: () => {
				if (!active) throw new Error("Local tools turned off.");
			},
			dispatch: async (req) => {
				seen.push(req);
				return {
					status: req.method === "POST" ? 201 : 200,
					contentType: "application/json; charset=utf-8",
					body: JSON.stringify({ ok: true, data: { echo: req.subPath, query: req.query, body: req.body } }),
					requestId: "req-test-1",
				};
			},
		});
		t.after(bridge.close);

		const dir = dirname(bridge.socketPath);
		assert.equal(statSync(dir).mode & 0o777, 0o700);
		assert.equal(statSync(bridge.socketPath).mode & 0o777, 0o600);

		// Construct RoamApiClient with ONLY socketPath — no baseUrl and no apiKey!
		const client = new RoamApiClient({ socketPath: bridge.socketPath, baseUrl: "", apiKey: "" });
		const cap = (await client.get("/capabilities", { query: { detail: "full" } })) as {
			ok: boolean;
			data: { echo: string; query: Array<{ k: string; v: string }> };
		};
		assert.equal(cap.ok, true);
		assert.equal(cap.data.echo, "/capabilities");
		assert.deepEqual(cap.data.query, [{ k: "detail", v: "full" }]);

		const created = (await client.post("/triage/groups", { name: "Ops" })) as {
			ok: boolean;
			data: { echo: string; body: string };
		};
		assert.equal(created.ok, true);
		assert.equal(created.data.echo, "/triage/groups");
		assert.deepEqual(JSON.parse(created.data.body), { name: "Ops" });

		// Revoking local approval immediately fails closed with 403 local_revoked.
		active = false;
		await assert.rejects(
			() => client.get("/capabilities"),
			(err: unknown) => err instanceof RoamApiError && err.status === 403 && err.code === "local_revoked",
		);

		bridge.close();
		assert.equal(existsSync(dir), false);
		await assert.rejects(() => client.get("/capabilities"), RoamApiError);
	});

	it("dispatches full v1 read & write routes in-process through RoamLocalBridge with zero API key", async (t) => {
		const srv = await testServer({ plugins: [REPO_ROOT] }, context);
		t.after(() => srv.close(context));

		const alice = await owner(srv, context);
		const pi = await srv.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			try {
				return await things.pi({}, ctx);
			} finally {
				things.release();
			}
		}, context);
		assert.ok(pi as WorkspaceId);

		const sock = await openLocalRoamApi({
			check: () => {},
			dispatch: async (req) =>
				await srv.host.root(async (bgCtx) => {
					const localBridge = await bgCtx.get(RoamLocalBridge, {});
					try {
						return await localBridge.dispatch(
							{
								person: alice.person,
								personName: alice.name,
								method: req.method,
								subPath: req.subPath,
								query: req.query,
								...(req.body !== undefined ? { body: req.body } : {}),
								scopes: [...ALL_API_SCOPES],
							},
							bgCtx,
						);
					} finally {
						localBridge.release();
					}
				}, context),
		});
		t.after(sock.close);

		const client = new RoamApiClient({ socketPath: sock.socketPath, baseUrl: "", apiKey: "" });

		// 1. Read capabilities & workspaces without any API key or URL.
		const caps = (await client.get("/capabilities")) as { ok: boolean; data: { scopes: string[] } };
		assert.equal(caps.ok, true);
		assert.ok(caps.data.scopes.includes("threads:create"));
		assert.ok(caps.data.scopes.includes("triage:write"));

		const workspaces = (await client.get("/workspaces")) as { ok: boolean; data: Array<{ id: string }> };
		assert.equal(workspaces.ok, true);
		assert.ok(workspaces.data.some((w) => w.id === pi));

		// Create a real Project workspace and verify GET /projects discovers it via RolePlaces.
		const aliceClient = await srv.client(alice, context);
		let projId = "";
		await aliceClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				const made = await ws.makeWorkspace!(
					{ kind: Project.name, name: "Fleet Ops", input: { folder: tmpdir() } },
					ctx,
				);
				projId = made.workspace;
			} finally {
				ws.release();
			}
		}, context);

		const projects = (await client.get("/projects")) as { ok: boolean; data: Array<{ id: string; name: string }> };
		assert.equal(projects.ok, true);
		assert.ok(projects.data.some((p) => p.id === projId && p.name === "Fleet Ops"));

		// 2. Write operation (create & list triage group) succeeds end-to-end without any API key.
		const madeGroup = (await client.post("/triage/groups", { name: "Local Bridge Group" })) as {
			ok: boolean;
			data: { id: string; name: string };
		};
		assert.equal(madeGroup.ok, true);
		assert.equal(madeGroup.data.name, "Local Bridge Group");

		const groups = (await client.get("/triage/groups")) as { ok: boolean; data: Array<{ id: string; name: string }> };
		assert.equal(groups.ok, true);
		assert.ok(groups.data.some((g) => g.id === madeGroup.data.id && g.name === "Local Bridge Group"));
	});
});
