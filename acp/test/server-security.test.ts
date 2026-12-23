// Full Pi Roam 1.10.0 server/security/persistence integration tests via `testServer` and `kindServer`:
// - Strict single-owner Antigravity TOS enforcement (person, shared vs exclusive agent session,
//   Bob setRole(Alice)+unsetRole(Bob) bypass attempt, server caller, and UNPROBED custom wrapper!)
// - Fail-closed folder authorization when MachineConnections / ThisDevice is unavailable
// - Ephemeral owner-only login URL/device code (never stored in SQLite or exposed to viewers)
// - Atomic concurrent canonical `profileDir` overlap refusal + `$HOME` refusal + `0700` mode check
// - Remote machine target refusal with explicit Pi Roam 1.10.0 seam message
// - Mistral Vibe API key stored ONLY in Pi Roam `Secrets` (never plaintext in SQLite)
// - `cancel` stays open to another person with the session tick
// - Startup recovery after restart (no session stuck in running/waiting_permission)

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	kindServer,
	owner,
	person,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { AcpProviderKind, type AcpSessionId, AcpSessionKind } from "../contract.ts";
import { acpPlugin } from "../plugin.ts";
import acpServer from "../server.ts";
import { AcpStore } from "../store.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));
const MOCK_AGY = path.join(PLUGIN_ROOT, "test", "mock-acp-agent.mjs");
const MOCK_VIBE = path.join(PLUGIN_ROOT, "test", "mock-vibe-agent.mjs");

let scratchDir: string;
let srv: TestServer;
let pi: WorkspaceId;

beforeEach(async () => {
	scratchDir = mkdtempSync(path.join(tmpdir(), "acp-srv-"));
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
	rmSync(scratchDir, { recursive: true, force: true });
});

async function asPrincipal<T>(
	server: TestServer,
	principal: PiRoamPrincipal,
	fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await server.client(principal, context);
	return await client.root(fn, context);
}

async function makePiSessionWorkspace(
	server: TestServer,
	principal: PiRoamPrincipal,
	name: string,
	options?: { readonly isPrivate?: boolean },
): Promise<SessionId> {
	const sessionId = await asPrincipal(server, principal, async (ctx) => {
		const ws = await ctx.get(Workspace, { workspace: pi });
		try {
			const made = await ws.makeWorkspace!(
				{
					kind: SessionWorkspace.name,
					name,
					input: {},
				},
				ctx,
			);
			return made.workspace as SessionId;
		} finally {
			ws.release();
		}
	});
	if (options?.isPrivate) {
		await asPrincipal(server, principal, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: sessionId });
			try {
				await ws.setPrivate!({ private: true }, ctx);
			} finally {
				ws.release();
			}
		});
	}
	return sessionId;
}

describe("acp server security, persistence, and Pi Roam 1.10.0 integration", () => {
	it("enforces strict single-owner Antigravity policy against another person, shared/spoofed agent sessions, server caller, and unprobed custom wrappers", async () => {
		const alice = await owner(srv, context);
		// Bob is an Editor on Pi (can create sessions & projects), and Alice grants Bob Admin directly on the provider
		// to prove even a provider-Admin non-owner is refused on personal Antigravity operations.
		const bob = await person(srv, { name: "Bob", in: [pi], role: "editor" }, context);

		// Alice creates an Antigravity provider in Pi and explicitly grants Bob Admin on it.
		const providerId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				const made = await ws.makeThing!(
					{
						kind: AcpProviderKind.name,
						name: "Alice Antigravity",
						input: { harness: "antigravity", binaryPath: MOCK_AGY },
					},
					ctx,
				);
				await ws.setRole!({ thing: made.thing, party: { kind: "person", person: bob.person }, role: "admin" }, ctx);
				return made.thing;
			} finally {
				ws.release();
			}
		});

		const providerInfo = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: providerId });
			try {
				return await ref.refreshModels!({}, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(statSync(providerInfo.profileDir).mode & 0o777, 0o700);
		assert.equal(providerInfo.isAntigravity, true);
		assert.equal(providerInfo.capabilities.protocolVersion, 1);

		// 1. Bob (another person, even as Admin!) is REFUSED refreshing models on Alice's Antigravity provider.
		await refused(
			asPrincipal(srv, bob, async (ctx) => {
				const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: providerId });
				try {
					await ref.refreshModels!({}, ctx);
				} finally {
					ref.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// 2. Bob is REFUSED creating an AcpSessionKind pointing to Alice's Antigravity provider.
		await refused(
			asPrincipal(srv, bob, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					await ws.makeThing!(
						{
							kind: AcpSessionKind.name,
							name: "Bob Steal Attempt",
							input: { providerId, folder: srv.home },
						},
						ctx,
					);
				} finally {
					ws.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// 3. Alice creates an Antigravity session & drives it successfully.
		const sessionId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpSessionKind.name,
							name: "Alice Session",
							input: { providerId, folder: srv.home },
						},
						ctx,
					)
				).thing as AcpSessionId;
			} finally {
				ws.release();
			}
		});

		const reply = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: sessionId });
			try {
				return await ref.prompt!({ text: "hello alice" }, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(reply.status, "idle");
		assert.match(reply.transcript[reply.transcript.length - 1]!.text, /hello alice/);

		// 4. Bob (another person) is REFUSED prompting Alice's Antigravity session.
		await refused(
			asPrincipal(srv, bob, async (ctx) => {
				const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: sessionId });
				try {
					await ref.prompt!({ text: "bob hijack" }, ctx);
				} finally {
					ref.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// 5. Bob CAN still call `cancel` on the session (cancel remains open to anyone with the session tick!).
		const cancelledState = await asPrincipal(srv, bob, async (ctx) => {
			const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: sessionId });
			try {
				return await ref.cancel!({}, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(cancelledState.status, "idle");

		// 6. Bob's Pi session is REFUSED even if Bob adds Alice AND unsets his own role!
		const bobPiSession = await makePiSessionWorkspace(srv, bob, "Bob Pi Session");
		await asPrincipal(srv, bob, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: bobPiSession });
			try {
				await ws.setRole!({ party: { kind: "person", person: alice.person }, role: "admin" }, ctx);
				await ws.unsetRole!({ party: { kind: "person", person: bob.person } }, ctx);
			} finally {
				ws.release();
			}
		});
		const bobWorkerPrincipal: PiRoamPrincipal = { kind: "worker", session: bobPiSession };
		await refused(
			asPrincipal(srv, bobWorkerPrincipal, async (ctx) => {
				const ref = await ctx.get(AcpSessionKind.contract, { workspace: bobPiSession, thing: sessionId });
				try {
					await ref.prompt!({ text: "bob spoofed maker hijack" }, ctx);
				} finally {
					ref.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// 7. A SHARED Alice Pi session (where Bob also inherits access on Pi) is REFUSED for Antigravity!
		const sharedAlicePiSession = await makePiSessionWorkspace(srv, alice, "Alice Shared Session", {
			isPrivate: false,
		});
		await refused(
			asPrincipal(srv, { kind: "worker", session: sharedAlicePiSession }, async (ctx) => {
				const ref = await ctx.get(AcpSessionKind.contract, {
					workspace: sharedAlicePiSession,
					thing: sessionId,
				});
				try {
					await ref.prompt!({ text: "shared session attempt" }, ctx);
				} finally {
					ref.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// 8. Alice's EXCLUSIVE single-person Pi session (Private, so non-admin Bob has zero access!)
		//    IS allowed to delegate to Alice's Antigravity session!
		const privateAlicePiSession = await makePiSessionWorkspace(srv, alice, "Alice Private Session", {
			isPrivate: true,
		});
		const agentPromptRes = await asPrincipal(srv, { kind: "worker", session: privateAlicePiSession }, async (ctx) => {
			const ref = await ctx.get(AcpSessionKind.contract, {
				workspace: privateAlicePiSession,
				thing: sessionId,
			});
			try {
				return await ref.prompt!({ text: "from alice private agent" }, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(agentPromptRes.status, "idle");
		assert.match(agentPromptRes.transcript[agentPromptRes.transcript.length - 1]!.text, /from alice private agent/);

		// 9. `server` caller is REFUSED for personal Antigravity operations!
		await refused(
			srv.host.root(async (ctx) => {
				const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: sessionId });
				try {
					await ref.prompt!({ text: "server caller attempt" }, ctx);
				} finally {
					ref.release();
				}
			}, context),
			"forbidden",
			"errOwnerOnly",
		);

		// 10. CRITICAL REGRESSION (#1): UNPROBED `custom` provider wrapping Antigravity!
		// Alice creates a custom provider whose binary name does NOT contain "agy", and NEVER calls refreshModels.
		const unprobedCustomId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Unprobed Custom Wrapper",
							input: { harness: "custom", binaryPath: MOCK_AGY },
						},
						ctx,
					)
				).thing;
			} finally {
				ws.release();
			}
		});

		// Bob creates a session before probing (provider doesn't know yet it's Antigravity), then calls prompt ->
		// server runs `initialize`, detects `agentInfo: "Antigravity ACP Server"` BEFORE `session/new`,
		// tears down process, persists `isAntigravity: true`, and throws forbidden("errOwnerOnly")!
		const unprobedSessionId = await asPrincipal(srv, bob, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpSessionKind.name,
							name: "Bob Unprobed Custom Session",
							input: { providerId: unprobedCustomId, folder: srv.home },
						},
						ctx,
					)
				).thing as AcpSessionId;
			} finally {
				ws.release();
			}
		});

		await refused(
			asPrincipal(srv, bob, async (ctx) => {
				const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: unprobedSessionId });
				try {
					await ref.prompt!({ text: "bypass attempt on unprobed custom" }, ctx);
				} finally {
					ref.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// And the provider is now permanently marked `isAntigravity: true` in SQLite!
		const updatedCustom = await srv.host.root(async (ctx) => {
			const store = await ctx.get(AcpStore, {});
			try {
				return await store.getProvider({ thing: unprobedCustomId }, ctx);
			} finally {
				store.release();
			}
		}, context);
		assert.equal(updatedCustom?.info.isAntigravity, true);
	});

	it("keeps login URLs/codes ephemeral in server memory (never in SQLite or viewer state) and owner-gated", async () => {
		const alice = await owner(srv, context);
		const bob = await person(srv, { name: "Bob", in: [pi], role: "admin" }, context);

		const providerId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Headless Login Provider",
							input: { harness: "antigravity", binaryPath: MOCK_AGY },
						},
						ctx,
					)
				).thing;
			} finally {
				ws.release();
			}
		});

		const challenge = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: providerId });
			try {
				return await ref.startLogin!({}, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(challenge.status, "in_progress");
		assert.equal(challenge.loginUrl, "https://accounts.google.example/o/oauth2/auth?mock=1");

		// Viewer-readable provider info and SQLite row must NOT contain loginUrl or userCode!
		const rawRec = await srv.host.root(async (ctx) => {
			const store = await ctx.get(AcpStore, {});
			try {
				return await store.getProvider({ thing: providerId }, ctx);
			} finally {
				store.release();
			}
		}, context);
		assert.equal(JSON.stringify(rawRec).includes("accounts.google.example"), false);
		assert.equal(JSON.stringify(rawRec).includes("loginUrl"), false);

		// Alice can read the live challenge via owner-gated `getLoginChallenge`.
		const fetched = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: providerId });
			try {
				return await ref.getLoginChallenge!({}, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(fetched.loginUrl, "https://accounts.google.example/o/oauth2/auth?mock=1");

		// Bob is REFUSED `getLoginChallenge`.
		await refused(
			asPrincipal(srv, bob, async (ctx) => {
				const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: providerId });
				try {
					await ref.getLoginChallenge!({}, ctx);
				} finally {
					ref.release();
				}
			}),
			"forbidden",
			"errOwnerOnly",
		);

		// Complete login cleanly.
		const done = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: providerId });
			try {
				return await ref.completeLogin!({ code: "test-code-xyz" }, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(done.status, "authenticated");
	});

	it("enforces atomic profileDir overlap check, refuses $HOME and remote machines, and keeps Mistral Vibe API keys in Secrets only", async () => {
		const alice = await owner(srv, context);
		const profileDir = path.join(scratchDir, "shared-profile");
		mkdirSync(profileDir, { recursive: true, mode: 0o700 });

		// Refuses $HOME as profileDir.
		await assert.rejects(
			asPrincipal(srv, alice, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Home Dir Bad",
							input: { harness: "mistral-vibe", binaryPath: MOCK_VIBE, profileDir: homedir() },
						},
						ctx,
					);
				} finally {
					ws.release();
				}
			}),
			/Refusing/,
		);

		// Atomic concurrent creation with the SAME profileDir: exactly 1 succeeds, 1 is refused!
		const [r1, r2] = await Promise.allSettled([
			asPrincipal(srv, alice, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					return (
						await ws.makeThing!(
							{
								kind: AcpProviderKind.name,
								name: "Concurrent A",
								input: { harness: "mistral-vibe", binaryPath: MOCK_VIBE, profileDir },
							},
							ctx,
						)
					).thing;
				} finally {
					ws.release();
				}
			}),
			asPrincipal(srv, alice, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					return (
						await ws.makeThing!(
							{
								kind: AcpProviderKind.name,
								name: "Concurrent B",
								input: { harness: "mistral-vibe", binaryPath: MOCK_VIBE, profileDir },
							},
							ctx,
						)
					).thing;
				} finally {
					ws.release();
				}
			}),
		]);
		const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
		const rejected = [r1, r2].filter((r) => r.status === "rejected");
		assert.equal(fulfilled.length, 1);
		assert.equal(rejected.length, 1);
		const vibeProviderId = (fulfilled[0] as PromiseFulfilledResult<import("@earendil-works/pi-roam/v1").ThingId>)
			.value;

		// Nested profileDir overlap is also refused.
		await refused(
			asPrincipal(srv, alice, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Overlap Nested",
							input: {
								harness: "mistral-vibe",
								binaryPath: MOCK_VIBE,
								profileDir: path.join(profileDir, "nested"),
							},
						},
						ctx,
					);
				} finally {
					ws.release();
				}
			}),
			"invalid",
			"errProfileOverlap",
		);

		// Remote machine target is cleanly refused.
		await refused(
			asPrincipal(srv, alice, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Remote Target",
							input: {
								harness: "mistral-vibe",
								binaryPath: MOCK_VIBE,
								machine: "remote-ssh-host-1" as MachineId,
							},
						},
						ctx,
					);
				} finally {
					ws.release();
				}
			}),
			"invalid",
			"errRemoteUnsupported",
		);

		// Store API key in Secrets, confirm never exposed in SQL/info, confirm injected into vibe-acp!
		const secretKey = "sk-mistral-super-secret-value-999";
		const auth = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpProviderKind.contract, { workspace: pi, thing: vibeProviderId });
			try {
				return await ref.setApiKey!({ apiKey: secretKey }, ctx);
			} finally {
				ref.release();
			}
		});
		assert.equal(auth.hasApiKey, true);
		assert.equal(JSON.stringify(auth).includes(secretKey), false);

		const rawRec = await srv.host.root(async (ctx) => {
			const store = await ctx.get(AcpStore, {});
			try {
				return await store.getProvider({ thing: vibeProviderId }, ctx);
			} finally {
				store.release();
			}
		}, context);
		assert.ok(rawRec);
		assert.ok(rawRec.apiKeyToken.length > 0);
		assert.equal(JSON.stringify(rawRec).includes(secretKey), false);

		const vibeSessionId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpSessionKind.name,
							name: "Vibe Session",
							input: { providerId: vibeProviderId, folder: srv.home },
						},
						ctx,
					)
				).thing as AcpSessionId;
			} finally {
				ws.release();
			}
		});

		const vibeReply = await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: vibeSessionId });
			try {
				return await ref.prompt!({ text: "CHECK_API_KEY" }, ctx);
			} finally {
				ref.release();
			}
		});
		assert.match(vibeReply.transcript[vibeReply.transcript.length - 1]!.text, /API_KEY_PRESENT=true/);

		// Non-existent folder is refused by Pi Roam's `reachablePath`.
		await assert.rejects(
			asPrincipal(srv, alice, async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: pi });
				try {
					await ws.makeThing!(
						{
							kind: AcpSessionKind.name,
							name: "Bad Folder",
							input: {
								providerId: vibeProviderId,
								folder: path.join(scratchDir, "does-not-exist-xyz"),
							},
						},
						ctx,
					);
				} finally {
					ws.release();
				}
			}),
			/ENOENT|invalid|outside/i,
		);
	});

	it("fails CLOSED on provider/folder authorization when MachineConnections / ThisDevice is absent", async () => {
		// Isolated kindServer without `pi.environments` or `pi.files`: must FAIL CLOSED,
		// never fall back to raw local `fs.stat`!
		const k = await kindServer(
			{ name: acpPlugin.name, root: PLUGIN_ROOT, server: acpServer },
			AcpProviderKind,
			context,
		);
		try {
			const ann = await k.person("Ann");
			await k.role(k.pi, k.pi, { kind: "person", person: ann.person }, "admin");
			await assert.rejects(
				k.host.root(
					async (ctx) => {
						const ws = await ctx.get(Workspace, { workspace: k.pi });
						try {
							await ws.makeThing!(
								{
									kind: AcpProviderKind.name,
									name: "No Machine Env",
									input: { harness: "mistral-vibe", binaryPath: MOCK_VIBE },
								},
								ctx,
							);
						} finally {
							ws.release();
						}
					},
					context,
					{ principal: ann },
				),
				/environments\.connections|refusing|forbidden/i,
			);
		} finally {
			await k.close();
		}
	});

	it("recovers sessions stuck in running/waiting_permission cleanly on server restart", async () => {
		const alice = await owner(srv, context);
		const providerId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpProviderKind.name,
							name: "Recovery Provider",
							input: { harness: "mistral-vibe", binaryPath: MOCK_VIBE },
						},
						ctx,
					)
				).thing;
			} finally {
				ws.release();
			}
		});

		const sessionId = await asPrincipal(srv, alice, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (
					await ws.makeThing!(
						{
							kind: AcpSessionKind.name,
							name: "Stuck Session",
							input: { providerId, folder: srv.home },
						},
						ctx,
					)
				).thing as AcpSessionId;
			} finally {
				ws.release();
			}
		});

		await srv.host.root(async (ctx) => {
			const store = await ctx.get(AcpStore, {});
			try {
				const rec = await store.getSession({ thing: sessionId }, ctx);
				assert.ok(rec);
				await store.saveSession(
					{
						thing: sessionId,
						session: {
							...rec.session,
							status: "waiting_permission",
							pendingPermission: {
								requestId: "perm-stale",
								title: "Stale permission",
								description: "",
								kind: "execute",
								isInteraction: false,
								options: [],
								createdAt: Date.now(),
							},
						},
					},
					ctx,
				);
			} finally {
				store.release();
			}
		}, context);

		srv = await srv.restart(context);

		await asPrincipal(srv, alice, async (ctx) => {
			const ref = await ctx.get(AcpSessionKind.contract, { workspace: pi, thing: sessionId });
			try {
				await until(
					ref.session!,
					(s) => s.status === "error" && s.pendingPermission === null && /restart/i.test(s.error),
					within("startup recovery", ctx),
				);
			} finally {
				ref.release();
			}
		});
	});
});
