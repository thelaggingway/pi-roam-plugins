// Unit and Pi Roam integration tests for the dynamic Bifrost Gateway ModelProvider plugin.

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import { type AttemptId, CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { owner as machineOwner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { BIFROST_PROVIDER, BifrostKind, BifrostManager } from "../contract.ts";
import { type BifrostSnapshot, isLocalUrl, match } from "../data.ts";
import {
	fetchBifrostModels,
	hostLabelOf,
	modelsEndpointOf,
	normalizeBaseUrl,
	parseBifrostModels,
	perMillion,
	scrubBifrostError,
} from "../models.ts";
import {
	buildUnifiedSnapshot,
	buildUsageSnapshot,
	fetchUsageUrl,
	mergeLocalRows,
	usageEndpointOf,
} from "../snapshot.server.ts";

const PLUGIN_DIR = fileURLToPath(new URL("..", import.meta.url));
const FLOW = flowOf(BifrostKind);

test("URL normalization, pricing conversion, and secret scrubbing", () => {
	assert.equal(normalizeBaseUrl("https://gateway.example.com"), "https://gateway.example.com/v1");
	assert.equal(normalizeBaseUrl("https://gateway.example.com/v1/"), "https://gateway.example.com/v1");
	assert.equal(normalizeBaseUrl("http://127.0.0.1:8083/v1"), "http://127.0.0.1:8083/v1");
	assert.equal(modelsEndpointOf("https://gateway.example.com"), "https://gateway.example.com/v1/models");
	assert.equal(hostLabelOf("https://gateway.example.com/v1"), "gateway.example.com");
	assert.throws(() => normalizeBaseUrl("ftp://api.example.com"), /http/);
	assert.throws(() => normalizeBaseUrl("https://user:secret@api.example.com/v1"), /credentials/);

	assert.equal(perMillion("0.0000007650"), 0.765);
	assert.equal(perMillion("0.0000022950"), 2.295);
	assert.equal(perMillion(undefined), 0);

	const scrubbed = scrubBifrostError("401 failed with sk-bf-secret12345 and Authorization: Bearer sk-1234567890abcd");
	assert.ok(!scrubbed.includes("sk-bf-secret12345"));
	assert.ok(!scrubbed.includes("sk-1234567890abcd"));
});

test("parseBifrostModels extracts chat models, pricing, reasoning efforts, modalities, and skips embeddings", () => {
	const parsed = parseBifrostModels(
		{
			data: [
				{
					id: "Boundless/deepseek/deepseek-v4.1-flash-1214",
					context_length: 1_048_576,
					max_output_tokens: 393_216,
					mode: "chat",
					endpoints: ["/v1/chat/completions"],
					pricing: {
						prompt: "0.0000000980",
						completion: "0.0000002900",
						input_cache_read: "0.0000000250",
					},
					reasoning: { toggle: true, supported_efforts: ["low", "high", "max"], mandatory: false },
					supported_parameters: ["reasoning", "reasoning_effort", "tools"],
				},
				{
					id: "openai/gpt-5.4-pro",
					context_length: 400_000,
					max_output_tokens: 32_768,
					mode: "chat",
					endpoints: ["/v1/responses"],
					pricing: { prompt: "0.000002", completion: "0.000008" },
					reasoning: { supported_efforts: ["medium", "high", "xhigh"], mandatory: true },
				},
				{
					id: "Neuralwatt/qwen3-embedding-8b",
					mode: "embedding",
					endpoints: ["/v1/embeddings"],
				},
			],
		},
		"https://gateway.example.com/v1",
		BIFROST_PROVIDER,
	);

	assert.equal(parsed.skippedCount, 1);
	assert.equal(parsed.models.length, 2);

	const deepseek = parsed.models.find((m) => m.id === "Boundless/deepseek/deepseek-v4.1-flash-1214");
	assert.ok(deepseek);
	assert.equal(deepseek.api, "openai-completions");
	assert.equal(deepseek.contextWindow, 1_048_576);
	assert.equal(deepseek.maxTokens, 393_216);
	assert.equal(deepseek.reasoning, true);
	assert.deepEqual(deepseek.efforts, ["off", "low", "high", "xhigh"]);
	assert.deepEqual(deepseek.input, ["text"]);
	assert.equal(deepseek.cost.input, 0.098);
	assert.equal(deepseek.cost.output, 0.29);
	assert.equal(deepseek.cost.cacheRead, 0.025);

	const gpt = parsed.models.find((m) => m.id === "openai/gpt-5.4-pro");
	assert.ok(gpt);
	assert.equal(gpt.api, "openai-responses");
	assert.deepEqual(gpt.efforts, ["medium", "high", "xhigh"]);
	assert.deepEqual(gpt.input, ["text", "image"]);
});

test("fetchBifrostModels sends Bearer + x-bf-vk headers and scrubs errors", async () => {
	const received: Record<string, string | undefined>[] = [];
	const result = await fetchBifrostModels("https://gw.example.com/v1", "sk-bf-test-key", BIFROST_PROVIDER, {
		fetchFn: (async (url, init) => {
			assert.equal(String(url), "https://gw.example.com/v1/models");
			const headers = init?.headers as Record<string, string>;
			received.push({ auth: headers.Authorization, vk: headers["x-bf-vk"] });
			return new Response(
				JSON.stringify({
					data: [
						{ id: "gemini/gemini-2.5-pro", context_length: 1_000_000, max_output_tokens: 65_536, mode: "chat" },
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch,
	});
	assert.deepEqual(received, [{ auth: "Bearer sk-bf-test-key", vk: "sk-bf-test-key" }]);
	assert.equal(result.models.length, 1);
	assert.equal(result.models[0]?.reasoning, true);
	assert.deepEqual(result.models[0]?.input, ["text", "image"]);
});

async function completeKeySignIn(
	client: Awaited<ReturnType<Awaited<ReturnType<typeof testServer>>["client"]>>,
	key: string,
): Promise<AttemptId> {
	return await client.root(async (ctx) => {
		const signIn = await ctx.get(CredentialSignIn, {});
		const watch = await signIn.attempt.watch(ctx);
		let latest = watch.value;
		watch.start(async (call) => {
			if (call.kind === "value") latest = call.value;
		});
		try {
			const attempt = await signIn.start({ flow: FLOW, method: "api_key" }, ctx);
			let answered = false;
			for (let i = 0; i < 120; i++) {
				const cur = latest;
				if (cur?.status === "done" && cur.attempt === attempt) return attempt;
				if (cur?.status === "ended" && cur.attempt === attempt) {
					throw new Error(`Sign-in ended: ${JSON.stringify(cur)}`);
				}
				if (cur?.status === "working" && cur.attempt === attempt && cur.prompt && !answered) {
					answered = true;
					await signIn.answer({ prompt: cur.prompt.prompt, value: key }, ctx);
				}
				await delay(25);
			}
			throw new Error(`Timed out waiting for Bifrost sign-in attempt (latest=${JSON.stringify(latest)})`);
		} finally {
			watch.stop();
			signIn.release();
		}
	}, context);
}

test("unified snapshot supports remote-only and local+gateway hybrid rows cleanly", async () => {
	assert.equal(isLocalUrl("http://127.0.0.1:8083/v1"), true);
	assert.equal(isLocalUrl("http://localhost:9092/v1"), true);
	assert.equal(isLocalUrl("https://gateway.example.com/v1"), false);

	const parsed = parseBifrostModels(
		{
			data: [
				{
					id: "Lyber/kimi-k31-pro-abliterated",
					context_length: 262_144,
					max_output_tokens: 32_768,
					mode: "chat",
					pricing: { prompt: "0.000001", completion: "0.000003" },
					reasoning: { supported_efforts: ["low", "high"] },
				},
			],
		},
		"https://gateway.example.com/v1",
		BIFROST_PROVIDER,
	);
	const snap = await buildUnifiedSnapshot(
		[
			{
				thing: "gw-1",
				baseUrl: "https://gateway.example.com/v1",
				status: "signedIn",
				models: parsed.models,
				skippedCount: 0,
				refreshedAt: Date.now(),
				lastCheckedAt: Date.now(),
				lastError: "",
			},
		],
		{ probeLocal: false },
	);
	assert.equal(snap.mode, "remote");
	assert.equal(snap.local, null);
	assert.equal(snap.warnings.length, 0);
	assert.equal(snap.rows.length, 1);
	assert.equal(snap.rows[0]?.provider, "Lyber");
	assert.equal(match(snap.rows[0]!, "Reasoning"), true);
	assert.equal(match(snap.rows[0]!, "In Pi"), true);

	const localOnly = mergeLocalRows(
		{ "Lyber/kimi-k31-pro-abliterated": { mode: "chat", max_input_tokens: 262_144, max_output_tokens: 32_768 } },
		new Map([["Lyber/kimi-k31-pro-abliterated", false]]),
		new Map([["Lyber/kimi-k31-pro-abliterated", false]]),
		null,
		null,
	);
	assert.equal(localOnly.length, 1);
	assert.equal(localOnly[0]?.source, "local");
});

test("BifrostGateway end-to-end: Make -> live discovery -> refresh -> setBaseUrl -> signInAgain -> authorize -> access control", async () => {
	let catalogVersion = 1;
	let lastAuthHeader = "";
	let lastVkHeader = "";
	const gatewayServer = http.createServer((req, res) => {
		lastAuthHeader = String(req.headers.authorization ?? "");
		lastVkHeader = String(req.headers["x-bf-vk"] ?? "");
		if (req.url === "/v1/models") {
			const models =
				catalogVersion === 1
					? [
							{
								id: "Boundless/qwen/qwen3-coder",
								context_length: 262_144,
								max_output_tokens: 32_768,
								mode: "chat",
								endpoints: ["/v1/chat/completions"],
								pricing: { prompt: "0.0000005", completion: "0.0000015" },
								reasoning: { supported_efforts: ["low", "high"], toggle: true },
							},
						]
					: [
							{
								id: "Boundless/qwen/qwen3-coder",
								context_length: 262_144,
								max_output_tokens: 32_768,
								mode: "chat",
							},
							{
								id: "anthropic/claude-opus-4-6",
								context_length: 1_000_000,
								max_output_tokens: 64_000,
								mode: "chat",
								reasoning: { supported_efforts: ["low", "medium", "high", "xhigh"] },
							},
						];
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ data: models }));
			return;
		}
		res.writeHead(404);
		res.end("not found");
	});

	await new Promise<void>((resolve) => gatewayServer.listen(0, "127.0.0.1", () => resolve()));
	const port = (gatewayServer.address() as AddressInfo).port;
	const baseUrl = `http://127.0.0.1:${port}/v1`;

	const srv = await testServer({ plugins: [PLUGIN_DIR] }, context);
	try {
		const { pi } = await thingsStore(srv.host, context);
		const owner = await machineOwner(srv, context);
		const viewer = await person(srv, { name: "Viewer", in: [pi], role: "viewer" }, context);
		const ownerClient = await srv.client(owner, context);
		const viewerClient = await srv.client(viewer, context);

		const attempt = await completeKeySignIn(ownerClient, "sk-bf-live-1");

		const thingId = await ownerClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			const made = await ws.makeThing!(
				{
					kind: BifrostKind.name,
					name: "My Bifrost",
					input: { baseUrl, attempt },
				},
				ctx,
			);
			ws.release();
			return made.thing;
		}, context);

		const providerId = thingId as ProviderId;
		assert.equal(lastAuthHeader, "Bearer sk-bf-live-1");
		assert.equal(lastVkHeader, "sk-bf-live-1");

		// Verify live config, efforts, and refreshModels
		await ownerClient.root(async (ctx) => {
			const held = await ctx.get(BifrostKind.contract, { workspace: pi, thing: thingId });
			const cfgWatch = await held.config!.watch(ctx);
			const effWatch = await held.efforts.watch(ctx);
			let cfg = cfgWatch.value;
			let eff = effWatch.value;
			cfgWatch.start(async (call) => {
				if (call.kind === "value") cfg = call.value;
			});
			effWatch.start(async (call) => {
				if (call.kind === "value") eff = call.value;
			});
			const currentCfg = () => cfg;
			try {
				assert.equal(currentCfg().baseUrl, baseUrl);
				assert.equal(currentCfg().modelCount, 1);
				assert.equal(currentCfg().lastError, null);
				assert.equal(eff.length, 1);
				assert.deepEqual(eff[0]?.levels, ["off", "low", "high"]);

				// Dynamically add a second model on gateway and refresh
				catalogVersion = 2;
				await held.refreshModels!({}, ctx);
				for (let i = 0; i < 40 && currentCfg().modelCount !== 2; i++) await delay(25);
				assert.equal(currentCfg().modelCount, 2);
			} finally {
				cfgWatch.stop();
				effWatch.stop();
				held.release();
			}
		}, context);

		// Verify ModelDefinitions serves the discovered model definition
		const defRegistry = await srv.host.root(async (ctx) => {
			const reg = await srv.host.registry(ModelDefinitions, ctx);
			const defs = reg.value.get(BifrostKind.name);
			return await defs?.value.definition(providerId, "Boundless/qwen/qwen3-coder" as never, ctx);
		}, context);
		assert.ok(defRegistry && typeof defRegistry === "object");
		assert.equal((defRegistry as { contextWindow: number }).contextWindow, 262_144);

		// Verify SessionModels exposes the new Bifrost provider natively
		await ownerClient.root(async (ctx) => {
			const sm = await ctx.get(SessionModels, { workspace: pi, agents: "new" });
			const watch = await sm.providers.watch(ctx);
			let latestProviders = watch.value;
			watch.start(async (call) => {
				if (call.kind === "value") latestProviders = call.value;
			});
			try {
				let found = false;
				for (let i = 0; i < 40; i++) {
					if (latestProviders.includes(providerId)) {
						found = true;
						break;
					}
					await delay(25);
				}
				assert.ok(found, "SessionModels should include the Bifrost provider");
			} finally {
				watch.stop();
				sm.release();
			}
		}, context);

		// Verify authorize returns BOTH apiKey and x-bf-vk header + baseUrl
		const authResult = await srv.host.root(async (ctx) => {
			const prov = await ctx.get(BifrostKind.contract, { workspace: pi, thing: thingId });
			try {
				return await prov.authorize!({}, ctx);
			} finally {
				prov.release();
			}
		}, context);
		assert.equal(authResult.auth.apiKey, "sk-bf-live-1");
		assert.equal(authResult.auth.headers?.["x-bf-vk"], "sk-bf-live-1");
		assert.equal(authResult.auth.baseUrl, baseUrl);

		// Rotate key via signInAgain
		const attempt2 = await completeKeySignIn(ownerClient, "sk-bf-live-2");
		await ownerClient.root(async (ctx) => {
			const held = await ctx.get(BifrostKind.contract, { workspace: pi, thing: thingId });
			try {
				await held.signInAgain!({ attempt: attempt2 }, ctx);
			} finally {
				held.release();
			}
		}, context);
		assert.equal(lastVkHeader, "sk-bf-live-2");

		// Unauthorized viewer cannot access configure/setBaseUrl
		await viewerClient.root(async (ctx) => {
			const held = await ctx.get(BifrostKind.contract, { workspace: pi, thing: thingId });
			try {
				assert.equal(held.setBaseUrl, undefined);
				assert.equal(held.config, undefined);
			} finally {
				held.release();
			}
		}, context);

		// Verify unified BifrostManager snapshot + refreshAll (owner allowed, viewer denied)
		await ownerClient.root(async (ctx) => {
			const mgr = await ctx.get(BifrostManager, {});
			try {
				const snap = JSON.parse(await mgr.snapshot({}, ctx)) as BifrostSnapshot;
				assert.equal(snap.gateways.length, 1);
				assert.equal(snap.gateways[0]?.baseUrl, baseUrl);
				assert.equal(snap.gateways[0]?.isLocal, true);
				assert.equal(
					snap.rows.some((r) => r.id === "anthropic/claude-opus-4-6"),
					true,
				);
				const refreshed = await mgr.refreshAll({}, ctx);
				assert.equal(refreshed, 1);
			} finally {
				mgr.release();
			}
		}, context);

		await viewerClient.root(async (ctx) => {
			await assert.rejects(() => ctx.get(BifrostManager, {}), /Only the Pi owner/);
		}, context);

		// Restart server and verify persisted models + credentials rehydrate automatically without manual refresh
		const restarted = await srv.restart(context);
		try {
			const restartedOwner = await restarted.client(owner, context);
			await restartedOwner.root(async (ctx) => {
				const held = await ctx.get(BifrostKind.contract, { workspace: pi, thing: thingId });
				const cfgWatch = await held.config!.watch(ctx);
				try {
					let cfg = cfgWatch.value;
					cfgWatch.start(async (call) => {
						if (call.kind === "value") cfg = call.value;
					});
					for (let i = 0; i < 40 && cfg.modelCount !== 2; i++) await delay(25);
					assert.equal(cfg.modelCount, 2, "Persisted Bifrost models should rehydrate after server restart");
					assert.equal(cfg.baseUrl, baseUrl);
				} finally {
					cfgWatch.stop();
					held.release();
				}
			}, context);
		} finally {
			await restarted.close(context);
		}
	} finally {
		await srv.close(context);
		await new Promise<void>((resolve) => gatewayServer.close(() => resolve()));
	}
});

test("buildUsageSnapshot fetches /v1/usage with VK headers and scrubs failures", async () => {
	assert.equal(
		usageEndpointOf("https://pi-roam.tail3ca34c.ts.net:9092/v1"),
		"https://pi-roam.tail3ca34c.ts.net:9092/v1/usage",
	);

	let seenAuth = "";
	let seenVk = "";
	const usageServer = http.createServer((req, res) => {
		seenAuth = String(req.headers.authorization || "");
		seenVk = String(req.headers["x-bf-vk"] || "");
		if (req.url === "/v1/usage") {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(
				JSON.stringify({
					ok: true,
					version: 1,
					checkedAt: "2026-12-31T05:00:00.000Z",
					virtualKey: { name: "test-vk", authorizedProviderCount: 1 },
					gatewayTotals: { "7d": { requests: 12, totalTokens: 1000, cachedReadTokens: 200, costUsd: 0.12 } },
					providers: [
						{
							id: "boundless",
							name: "Boundless",
							upstreamSupported: true,
							status: "active",
							plan: "Pro",
							windows: [{ id: "plan", kind: "monthly", label: "Monthly", usedPercent: 2.6 }],
							balance: { amount: 97.42, currency: "USD" },
							checkedAt: "2026-12-31T05:00:00.000Z",
							stale: false,
						},
					],
				}),
			);
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise<void>((resolve) => usageServer.listen(0, "127.0.0.1", resolve));
	const port = (usageServer.address() as AddressInfo).port;
	try {
		const snap = await buildUsageSnapshot(
			[{ id: "gw-1", label: "local-test", baseUrl: `http://127.0.0.1:${port}/v1`, vk: "sk-bf-test-secret-123" }],
			{ probeLocal: false },
		);
		assert.equal(seenAuth, "Bearer sk-bf-test-secret-123");
		assert.equal(seenVk, "sk-bf-test-secret-123");
		assert.equal(snap.sources.length, 1);
		assert.equal(snap.sources[0]?.error, null);
		assert.equal(snap.sources[0]?.data?.providers[0]?.name, "Boundless");
		assert.equal(snap.sources[0]?.data?.providers[0]?.balance?.amount, 97.42);

		const failEntry = await fetchUsageUrl("bad", "bad", `http://127.0.0.1:${port}/missing`, "sk-bf-test-secret-123");
		assert.equal(failEntry.data, null);
		assert.match(failEntry.error ?? "", /HTTP 404/);
		assert.ok(!(failEntry.error ?? "").includes("sk-bf-test-secret-123"));
	} finally {
		await new Promise<void>((resolve) => usageServer.close(() => resolve()));
	}
});
