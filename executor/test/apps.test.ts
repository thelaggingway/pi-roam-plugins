import assert from "node:assert/strict";
import { it } from "node:test";
import {
	APP_LIST_PATH,
	APPS_MAX,
	appItems,
	appReferenceText,
	appsCacheKey,
	cachedAppsFor,
	discoverApps,
	filterApps,
	filterInlineApps,
	inlineAppItems,
	inspectApp,
	parseAppListResponse,
	pruneAppsCache,
	shouldAutoRefreshInline,
} from "../apps.ts";

const okCli = (payload: unknown) => ({ exitCode: 0, stdout: JSON.stringify(payload), stderr: "" });

const completedList = (apps: unknown[]) => ({
	status: "completed",
	execution: {
		ok: true,
		value: {
			path: APP_LIST_PATH,
			ok: true,
			value: apps,
		},
	},
});

type Call = { subcommand: string; args: string[]; stdin?: string };

function mockRun(responses: unknown[]) {
	const calls: Call[] = [];
	const run = async (request: Call) => {
		calls.push(request);
		const next = responses.shift();
		if (next && typeof next === "object" && "exitCode" in next) return next as ReturnType<typeof okCli>;
		return okCli(next);
	};
	return { calls, run };
}

it("discovers apps from appManagement.list and drops sensitive fields", async () => {
	const { calls, run } = mockRun([
		completedList([
			{
				id: "app-1",
				slug: "memory",
				name: "Memory",
				activeVersion: "1.2.3",
				code: "export default secret code",
				repository: "git@github.com:private/repo.git",
				owner: "owner-secret",
				activeDeployment: "prod",
				requirements: { env: "API_KEY=sk-secret-value-123456" },
				config: { token: "abc" },
			},
			{ id: "app-2", slug: "notion", name: "Notion", activeVersion: "0.9.0", code: "const secret = 'x';" },
		]),
	]);
	const result = await discoverApps(run);
	assert.equal(result.ok, true);
	assert.deepEqual(result.apps, [
		{ slug: "memory", name: "Memory", version: "1.2.3" },
		{ slug: "notion", name: "Notion", version: "0.9.0" },
	]);
	assert.deepEqual(calls, [{ subcommand: "call", args: [APP_LIST_PATH, "--input-file", "-"], stdin: "{}" }]);
	const serialized = JSON.stringify(result);
	assert.doesNotMatch(serialized, /secret code|owner-secret|sk-secret|private\/repo|API_KEY/);
});

it("fails closed for failed, pending, malformed, or unexpected listing responses", async () => {
	for (const response of [
		{ exitCode: 1, stdout: "", stderr: "auth failed" },
		{ exitCode: 0, stdout: "", stderr: "Not logged in" },
		okCli({ status: "pending_approval", requestId: "req-1" }),
		okCli({ status: "completed", execution: { ok: false, error: "boom" } }),
		okCli({ status: "completed", execution: { ok: true, value: { path: "tools.other", ok: true, value: [] } } }),
		okCli({ status: "completed", execution: { ok: true, value: { path: APP_LIST_PATH, ok: true, value: "bad" } } }),
		okCli({ ok: false, error: "internal" }),
	]) {
		const result = await discoverApps(async () => response as never);
		assert.equal(result.ok, false);
		assert.deepEqual(result.apps, []);
		assert.match(result.notice, /unavailable|Approval pending/);
		assert.doesNotMatch(JSON.stringify(result), /req-1|boom|Not logged in/);
	}
});

it("skips ambiguous duplicate slug entries with conflicting names or versions", async () => {
	const parsed = parseAppListResponse(
		okCli(
			completedList([
				{ slug: "alpha", name: "Alpha", activeVersion: "1.0.0" },
				{ slug: "alpha", name: "Alpha", activeVersion: "1.0.0" },
				{ slug: "beta", name: "Beta", activeVersion: "1.0.0" },
				{ slug: "beta", name: "Beta Two", activeVersion: "1.0.0" },
				{ slug: "gamma", name: "Gamma", activeVersion: "2.0.0" },
			]),
		) as never,
	);
	assert.deepEqual(parsed.apps, [
		{ slug: "alpha", name: "Alpha", version: "1.0.0" },
		{ slug: "gamma", name: "Gamma", version: "2.0.0" },
	]);
	assert.equal(parsed.ambiguous, 1);
});

it("sanitizes credentials and control characters in names; rejects invalid slugs", async () => {
	const result = await discoverApps(
		async () =>
			okCli(
				completedList([
					{ slug: "ok-app", name: "Bearer secret-token-value-123456", activeVersion: "1.0.0" },
					{ slug: "line\nbreak", name: "Bad", activeVersion: "1" },
					{ slug: "-leading", name: "Bad", activeVersion: "1" },
					{ slug: "other", name: "Name\twith\ncontrols", activeVersion: "2.0.0" },
				]),
			) as never,
	);
	assert.equal(result.ok, true);
	assert.deepEqual(result.apps, [
		{ slug: "other", name: "Name with controls", version: "2.0.0" },
		{ slug: "ok-app", name: "ok-app", version: "1.0.0" },
	]);
	assert.doesNotMatch(JSON.stringify(result), /secret-token-value/);
});

it("bounds very large inventory lists", async () => {
	const many = Array.from({ length: APPS_MAX + 15 }, (_, i) => ({
		slug: `app-${i}`,
		name: `App ${String(i).padStart(3, "0")}`,
		activeVersion: "1.0.0",
	}));
	const result = await discoverApps(async () => okCli(completedList(many)) as never);
	assert.equal(result.ok, true);
	assert.equal(result.apps.length, APPS_MAX);
	assert.equal(result.truncated, true);
	assert.match(result.notice, /truncated/);
});

it("isolates cached inventories by owner, host, and profile, and expires stale entries", () => {
	const now = 1_000_000;
	const entry = {
		key: appsCacheKey("person:owner-1", "https://api.executor.sh", "profile-a"),
		apps: [{ slug: "alpha", name: "Alpha", version: "1.0.0" }],
		loadedAt: now,
		expiresAt: now + 1000,
	};
	const otherOwner = appsCacheKey("person:other", "https://api.executor.sh", "profile-a");
	const otherProfile = appsCacheKey("person:owner-1", "https://api.executor.sh", "profile-b");
	const entries = [entry];
	assert.equal(cachedAppsFor(entries, entry.key, now).apps.length, 1);
	assert.equal(cachedAppsFor(entries, otherOwner, now).apps.length, 0);
	assert.equal(cachedAppsFor(entries, otherProfile, now).apps.length, 0);
	assert.equal(cachedAppsFor(entries, entry.key, now + 1000).apps.length, 0);
	assert.deepEqual(pruneAppsCache(entries, now + 1000), []);
});

it("inspects an app on demand with bounded pagination consuming the final page and metadata-only names", async () => {
	const { calls, run } = mockRun([
		{
			items: [
				{ path: "tools.alpha.list", description: "Bearer secret", input: "secret schema" },
				{ path: 'tools["alpha"].nested["tool-x"]', description: "ok" },
				{ path: "tools.other.list" },
				{ path: "tools.alpha.bad path" },
			],
			next: { offset: 4 },
		},
		{ items: [{ path: "tools.alpha.more" }], next: { offset: 8 } },
		{ items: [{ path: "tools.alpha.third" }], next: { offset: 12 } },
		{ items: [{ path: "tools.alpha.page-four" }], next: { offset: 16 } },
		{
			skills: [
				{ name: "boot", app: { slug: "alpha", name: "Alpha" }, content: "secret skill content" },
				{ name: "other-skill", app: { slug: "beta" } },
				{ name: "bad name", app: { slug: "alpha" } },
			],
		},
	]);
	const result = await inspectApp("alpha", run);
	assert.equal(result.slug, "alpha");
	assert.deepEqual(result.tools, [
		"tools.alpha.list",
		"tools.alpha.more",
		"tools.alpha.page-four",
		"tools.alpha.third",
		'tools["alpha"].nested["tool-x"]',
	]);
	assert.equal(result.tools.includes("tools.alpha.never"), false);
	assert.deepEqual(result.skills, ["boot"]);
	assert.equal(result.notice, "");
	assert.deepEqual(
		calls.map((c) => c.args),
		[
			["--namespace", "alpha", "--limit", "100"],
			["--namespace", "alpha", "--limit", "100", "--offset", "4"],
			["--namespace", "alpha", "--limit", "100", "--offset", "8"],
			["--namespace", "alpha", "--limit", "100", "--offset", "12"],
			[],
		],
	);
	assert.doesNotMatch(JSON.stringify(result), /secret|schema|content/);
});

it("refuses invalid inspection slugs and bounds tool pagination loops", async () => {
	let called = 0;
	const result = await inspectApp("../bad", async () => {
		called++;
		return okCli({ items: [] });
	});
	assert.equal(called, 0);
	assert.equal(result.slug, "");
	assert.match(result.notice, /unavailable/);
	const { calls, run } = mockRun([
		{ items: [{ path: "tools.alpha.one" }], next: { offset: 1 } },
		{ items: [{ path: "tools.alpha.two" }], next: { offset: 2 } },
		{ items: [{ path: "tools.alpha.three" }], next: { offset: 3 } },
		{ items: [{ path: "tools.alpha.four" }], next: { offset: 4 } },
		{ items: [{ path: "tools.alpha.five" }] },
		{ skills: [] },
	]);
	const bounded = await inspectApp("alpha", run);
	// Exactly four search pages are requested, and the fourth page's item is consumed (never dropped).
	assert.equal(calls.filter((c) => c.subcommand === "search").length, 4);
	assert.deepEqual(bounded.tools, ["tools.alpha.four", "tools.alpha.one", "tools.alpha.three", "tools.alpha.two"]);
});

it("handles partial inspection failures without retries", async () => {
	const events: Call[] = [];
	const result = await inspectApp("alpha", async (request) => {
		events.push(request);
		if (request.subcommand === "search") return { exitCode: 1, stdout: "", stderr: "search failed" };
		if (request.subcommand === "skills") return okCli({ skills: [{ name: "boot", app: { slug: "alpha" } }] });
		return okCli({});
	});
	assert.equal(result.slug, "alpha");
	assert.deepEqual(result.tools, []);
	assert.deepEqual(result.skills, ["boot"]);
	assert.match(result.notice, /Tool discovery unavailable/);
	assert.deepEqual(
		events.map((c) => c.subcommand),
		["search", "skills"],
	);
});

it("does not retry approvals and keeps discovery notice safe", async () => {
	const calls: Call[] = [];
	const result = await inspectApp("alpha", async (request) => {
		calls.push(request);
		return okCli({
			status: "completed",
			execution: { ok: true, value: { path: "tools.alpha.x", ok: true } },
			requestId: "req-private",
		});
	});
	assert.match(result.notice, /Approval pending/);
	assert.equal(calls.length, 1);
	assert.doesNotMatch(JSON.stringify(result), /req-private|tools\.alpha\.x/);
});

it("filters apps locally and builds harmless single-line reference items", () => {
	const apps = [
		{ slug: "memory", name: "Memory", version: "1.0.0" },
		{ slug: "notion", name: "Notion", version: "2.0.0" },
	];
	assert.deepEqual(
		filterApps(apps, "MEM").map((a) => a.slug),
		["memory"],
	);
	assert.deepEqual(
		filterApps(apps, "notion").map((a) => a.slug),
		["notion"],
	);
	assert.deepEqual(filterApps(apps, "zzz"), []);
	const items = appItems(
		apps,
		"",
		new Map([["memory", { slug: "memory", tools: ["tools.memory.a"], skills: ["boot"], notice: "" }]]),
	);
	assert.equal(items[0]?.id, "memory");
	assert.equal(items[0]?.alias, "memory");
	assert.equal(items[0]?.text, "@executor:memory");
	assert.equal(items[0]?.text?.includes("\n"), false);
	assert.match(items[0]?.preview?.split("\n")[0] ?? "", /Slug: memory/);
	assert.doesNotMatch(items[0]?.text ?? "", /1\.0\.0|Memory/);
	assert.equal(appReferenceText({ slug: "vendor-site" }), "@executor:vendor-site");
});

it("filters inline apps locally before bounding to 80 and ranks aliases", () => {
	const apps = Array.from({ length: 120 }, (_, i) => ({
		slug: `app-${String(i).padStart(3, "0")}`,
		name: i === 100 ? "Vendor Docs" : `App ${i}`,
		version: "1.0.0",
	}));
	assert.equal(apps[100]?.slug, "app-100");
	assert.deepEqual(
		filterInlineApps(apps, "vendor").map((a) => a.slug),
		["app-100"],
	);
	assert.deepEqual(
		filterInlineApps(apps, "@executor:app-100").map((a) => a.slug),
		["app-100"],
	);
	assert.equal(filterInlineApps(apps, "").length, 80);
	const items = inlineAppItems(apps, "vendor");
	assert.deepEqual(items, [
		{
			id: "app-100",
			label: "Vendor Docs",
			alias: "app-100",
			hint: "@executor:app-100",
			text: "@executor:app-100",
		},
	]);
});

it("decides lazy inline refresh only with both opt-ins, owner, and missing or expired cache", () => {
	const base = {
		inline: true,
		optedIn: true,
		refreshOptIn: true,
		owner: true,
		ready: true,
		loadedAt: 0,
		expiresAt: 0,
		failed: false,
		attempted: false,
		now: 1_000,
	};
	assert.equal(shouldAutoRefreshInline(base), true);
	assert.equal(shouldAutoRefreshInline({ ...base, inline: false }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, inline: undefined }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, optedIn: false }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, refreshOptIn: false }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, owner: false }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, ready: false }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, failed: true }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, attempted: true }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, loadedAt: 500, expiresAt: 2_000 }), false);
	assert.equal(shouldAutoRefreshInline({ ...base, loadedAt: 500, expiresAt: 1_000 }), true);
});
