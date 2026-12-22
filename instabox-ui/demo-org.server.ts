// The demo account's workspace: Secrets, keys, people, webhooks, identities, CI, templates. Its values are dropped as
// they come, as the API never answers one either.

import { list, number, record, text } from "../shared/json.ts";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
type Row = Record<string, unknown>;

export function demoOrg(org: string) {
	const secret = (name: string, delivery: string, hosts: string[], days: number, size: number): Row => ({
		id: `sec_${name}`,
		name,
		delivery,
		hosts,
		size,
		version: 1,
		createdAt: at(days),
		updatedAt: at(days),
	});
	const tables: Record<string, { member: string; id: string; rows: Row[] }> = {
		secrets: {
			member: "items",
			id: "name",
			rows: [
				secret("ANTHROPIC_API_KEY", "proxy", ["api.anthropic.com"], 41, 108),
				secret("GITHUB_TOKEN", "proxy", ["api.github.com", "github.com"], 17, 93),
				secret("DATABASE_URL", "env", [], 9, 121),
			],
		},
		identities: {
			member: "items",
			id: "name",
			rows: [
				{
					id: "idn_1",
					name: "deploy-api",
					audience: "https://deploy.example.invalid",
					hosts: ["deploy.example.invalid"],
					header: "Authorization",
					claimMetadata: ["app"],
					updatedAt: at(12),
				},
			],
		},
		keys: {
			member: "keys",
			id: "id",
			rows: [
				{
					id: "key_1",
					name: "ci",
					prefix: "ibk_demo1",
					scopes: ["machines:read", "machines:write"],
					createdAt: at(60),
					lastUsedAt: at(0.02),
					expiresAt: null,
				},
				{
					id: "key_2",
					name: "backup job",
					prefix: "ibk_demo2",
					scopes: ["images:read", "images:write"],
					createdAt: at(80),
					lastUsedAt: null,
					expiresAt: at(-10),
				},
			],
		},
		members: {
			member: "members",
			id: "userId",
			rows: [
				{ userId: 1, login: "demo", email: "demo@example.invalid", role: "owner", createdAt: at(210) },
				{ userId: 2, login: "ada", email: "ada@example.invalid", role: "admin", createdAt: at(120) },
				{ userId: 3, login: "lin", email: "lin@example.invalid", role: "member", createdAt: at(33) },
			],
		},
		invites: {
			member: "invites",
			id: "id",
			rows: [{ id: "inv_1", email: "sam@example.invalid", role: "member", createdAt: at(2), expiresAt: at(-5) }],
		},
		webhooks: {
			member: "items",
			id: "id",
			rows: [
				{
					id: "wh_1",
					url: "https://hooks.example.invalid/instabox",
					description: "Fleet channel",
					events: ["sandbox.error", "sandbox.deleted"],
					enabled: true,
					createdAt: at(40),
					updatedAt: at(4),
				},
			],
		},
	};
	let billing: Row = { spendCapUSD: 200, usageAlertPercent: 80, overageAlert: true, extraStarts: "fail" };
	let name = "Demo workspace";
	const about = () => ({
		id: org,
		name,
		kind: "workspace",
		tier: "team",
		role: "owner",
		createdAt: at(210),
		allowedSpecs: [2, 4, 8, 16, 32].map((vcpus) => ({ vcpus, memMiB: vcpus * 2048, persistentDiskGiB: 40 })),
		limits: {
			maxMachines: 100,
			maxRunning: 40,
			maxVCPUs: 32,
			maxDiskGiB: 1024,
			maxSnapshots: 200,
			maxStoredGiB: 2000,
			maxMembers: 25,
			startsPerMinute: 30,
			monthlyCreditUSD: 150,
			alwaysOn: true,
			...billing,
		},
		billing: { subscribed: true, status: "active", tier: "team", periodEnd: at(-9), cancelAtPeriodEnd: false },
	});

	return (method: string, url: URL, body: Row): Response | undefined => {
		const parts = url.pathname.split("/").slice(2).map(decodeURIComponent);
		if (parts[0] !== "orgs") return account(method, parts);
		const [, , area, id, verb] = parts;
		if (area === undefined) {
			if (method === "PATCH") name = text(body.name) || name;
			return Response.json(about());
		}
		if (area === "billing") {
			billing = { ...billing, ...body };
			return Response.json(about());
		}
		if (area === "github") return ci(id);
		if (area === "oauth") return Response.json({ grants: [] });
		const table = tables[area];
		if (table === undefined) return undefined;
		const find = () => table.rows.find((row) => String(row[table.id]) === id);
		const put = (row: Row) => {
			table.rows = [row, ...table.rows.filter((one) => one[table.id] !== row[table.id])];
			return row;
		};
		if (method === "GET" && id === undefined) return Response.json({ [table.member]: table.rows, maxEndpoints: 10 });
		if (method === "DELETE") {
			table.rows = table.rows.filter((one) => one !== find());
			return new Response(null, { status: 204 });
		}
		if (verb === "deliveries") return Response.json({ items: DELIVERIES(), nextCursor: null });
		if (verb === "test" || verb === "resend") return Response.json({ ok: true });
		if (verb === "rotate") return Response.json({ ...find(), secret: "whsec_demo_not_a_real_secret" });
		if (area === "secrets" && method === "PUT")
			return Response.json(
				put(secret(id ?? "", text(body.delivery), (body.hosts as string[]) ?? [], 0, text(body.value).length)),
			);
		if (area === "secrets") {
			for (const [key, value] of Object.entries(record(body.values)))
				put(secret(key, text(body.delivery), (body.hosts as string[]) ?? [], 0, text(value).length));
			return Response.json({ items: table.rows });
		}
		const row = { ...find(), ...body, updatedAt: at(0) };
		if (method === "PATCH") return Response.json(put(row));
		if (method === "PUT") return Response.json(put({ ...row, name: id }));
		const made: Row = { ...body, id: `${area}_${Date.now().toString(36)}`, createdAt: at(0), updatedAt: at(0) };
		if (area === "keys") {
			const days = number(body.expiresInDays);
			const apiKey = { ...made, prefix: "ibk_demo9", lastUsedAt: null, expiresAt: days > 0 ? at(-days) : null };
			put(apiKey);
			return Response.json({ apiKey, key: "ibk_demo_not_a_real_key" }, { status: 201 });
		}
		put(area === "invites" ? { ...made, expiresAt: at(-7) } : { enabled: true, ...made });
		return Response.json(area === "webhooks" ? { ...made, secret: "whsec_demo_not_a_real_secret" } : made, {
			status: 201,
		});
	};
}

function account(method: string, [kind]: readonly string[]): Response | undefined {
	if (method !== "GET") return Response.json({ id: "demo", status: "received" });
	switch (kind) {
		case "templates":
			return Response.json({ templates: TEMPLATES });
		case "sessions":
			return Response.json({
				sessions: [
					{
						id: "s_1",
						kind: "browser",
						current: false,
						createdAt: at(12),
						lastUsedAt: at(0.3),
						expiresAt: at(-18),
					},
				],
			});
		case "vault":
			return Response.json({ items: [] });
		case "gpu-queue":
			return Response.json({ entries: [] });
		case "support":
			return Response.json({ tickets: [] });
		default:
			return undefined;
	}
}

const TEMPLATES = [
	["universal", "Ubuntu with common languages, Docker and databases", "linux"],
	["agent-browser", "Coding agents and a browser with a desktop", "linux"],
	["ci", "The image GitHub Actions jobs run on", "linux"],
	["omarchy", "A Hyprland desktop", "linux"],
	["android", "Android emulator and SDK", "linux"],
].map(([id, description, os], place) => ({
	id,
	description,
	os,
	latest: true,
	creatable: true,
	default: place === 1,
	version: "2026-12-17",
}));

const DELIVERIES = () => [
	{ id: "d_1", eventType: "sandbox.error", state: "succeeded", attempts: 1, lastStatus: 200, createdAt: at(0.12) },
	{
		id: "d_2",
		eventType: "sandbox.deleted",
		state: "failed",
		attempts: 5,
		lastStatus: 502,
		lastError: "502 Bad Gateway",
		createdAt: at(1.4),
		retryable: true,
	},
];

function ci(what: string | undefined): Response {
	const job = (id: number, repo: string, state: string, conclusion: string, size: string, hours: number): Row => ({
		id,
		repo,
		state,
		conclusion,
		size,
		workflow: "test",
		job: ["unit", "browser", "lint"][id % 3],
		branch: id % 2 === 0 ? "main" : "retry-queue",
		wait: "9s",
		createdAt: at(hours / 24),
		startedAt: at(hours / 24 - 0.0002),
		...(state === "completed" ? { completedAt: at(hours / 24 - 0.004) } : {}),
	});
	if (what === "installations")
		return Response.json({ installations: [{ id: 1, account: "example", suspended: false }] });
	if (what === "stats") {
		const perDay = Array.from({ length: 14 }, (_, day) => ({
			date: at(13 - day).slice(0, 10),
			passed: 14 + ((day * 7) % 11),
			failed: day % 4 === 1 ? 3 : day % 3 === 0 ? 1 : 0,
			other: 0,
		}));
		const passed = perDay.reduce((sum, one) => sum + one.passed, 0);
		const failed = perDay.reduce((sum, one) => sum + one.failed, 0);
		return Response.json({
			days: 14,
			perDay,
			jobs: passed + failed,
			ran: passed + failed,
			passed,
			run: { p50: 148, p90: 402 },
			wait: { p50: 9, p90: 21 },
		});
	}
	const jobs = [
		job(6, "example/checkout", "started", "", "instabox-medium", 0.05),
		job(5, "example/checkout", "completed", "success", "instabox-medium", 0.6),
		job(4, "example/checkout", "completed", "failure", "instabox-large", 1.2),
		job(3, "example/docs", "completed", "success", "instabox-small", 5),
	];
	return Response.json({
		jobs,
		hasMore: false,
		linked: true,
		counts: { all: 4, running: 1, waiting: 0, failed: 1, refused: 0, succeeded: list(jobs).length - 2 },
	});
}
