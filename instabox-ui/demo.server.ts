// The instabox API as a stand-in with invented machines, answered in process while there is no sign-in. It speaks the
// API's own paths and JSON, so the demo runs the same code as an account: only the sending differs.

import { record, text } from "../shared/json.ts";
import type { Send } from "../shared/upstream.server.ts";
import { demoBox } from "./demo-box.server.ts";
import { demoOrg } from "./demo-org.server.ts";

const ORG = "org_demo";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GIB = 1024 ** 3;

export type Row = {
	id: string;
	name: string;
	state: string;
	template: string;
	vcpus: number;
	memGiB: number;
	diskGiB: number;
	labels: Record<string, string>;
	/** Dollars an hour while it runs, and hours run this month. */
	rate: number;
	hours: number;
	/** Hours since it last changed. */
	changed: number;
	more?: Record<string, unknown>;
};

export const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function rows(): Row[] {
	const row = (
		name: string,
		state: string,
		template: string,
		[vcpus, memGiB, diskGiB]: readonly [number, number, number],
		app: string,
		hours: number,
		changed: number,
		more?: Record<string, unknown>,
	): Row => ({
		id: `m_demo_${name.replaceAll("-", "_")}`,
		name,
		state,
		template,
		vcpus,
		memGiB,
		diskGiB,
		labels: { app, team: app === "ci" ? "platform" : "product" },
		rate: vcpus * 0.021 + memGiB * 0.0046,
		hours,
		changed,
		...(more === undefined ? {} : { more }),
	});
	return [
		row("checkout-api", "running", "universal", [4, 8, 40], "checkout", 212, 0.2),
		row("checkout-web", "running", "universal", [2, 4, 20], "checkout", 188, 1.4, { autoSuspendAfterSeconds: 0 }),
		row("agent-refactor-7", "running", "agent-browser", [8, 16, 60], "agents", 31, 0.1, {
			lastOom: { at: ago(5 * HOUR), process: "node", rssBytes: 14 * GIB },
			oomKills: 2,
		}),
		row("agent-docs-2", "suspended", "agent-browser", [4, 8, 40], "agents", 17, 9),
		row("ci-runner-arm", "stopped", "ci", [8, 16, 80], "ci", 64, 30),
		row("ci-runner-x64", "error", "ci", [8, 16, 80], "ci", 71, 3, {
			lastError: { code: "no_capacity", message: "No host has room for 8 vCPU right now. Try again shortly." },
		}),
		row("staging-db", "suspended", "universal", [4, 16, 120], "checkout", 96, 52, { deleteAt: ago(-20 * HOUR) }),
		row("design-review", "stopped", "omarchy", [4, 8, 40], "product", 8, 200),
	];
}

function machine(row: Row) {
	return {
		id: row.id,
		name: row.name,
		state: row.state,
		desiredState: row.state,
		revision: 1,
		operationId: null,
		template: { id: row.template, version: "2026-12-17" },
		spec: { vcpus: row.vcpus, memMiB: row.memGiB * 1024, persistentDiskGiB: row.diskGiB },
		storage: { sizeGiB: row.diskGiB },
		runtime: {},
		autoSuspendAfterSeconds: 900,
		maxRunMinutes: null,
		runStartedAt: row.state === "running" ? ago(row.changed * HOUR) : null,
		cooldownUntil: null,
		metadata: row.labels,
		vault: false,
		guestUser: "dev",
		orgId: ORG,
		createdAt: ago(40 * DAY),
		updatedAt: ago(row.changed * HOUR),
		...row.more,
	};
}

/** A machine's use this month as `/v1/usage/machines` says it. */
function used(row: Row) {
	return {
		id: row.id,
		name: row.name,
		metadata: row.labels,
		free: false,
		runningSeconds: row.hours * 3600,
		vcpuSeconds: row.hours * 3600 * row.vcpus,
		memGiBSeconds: row.hours * 3600 * row.memGiB,
		computeUSD: row.rate * row.hours,
		diskGiBSeconds: row.diskGiB * 21 * 86_400,
		diskUSD: row.diskGiB * 0.045,
		egressBytes: row.hours * 0.04 * GIB,
		egressUSD: row.hours * 0.003,
	};
}

/** Samples that look like work: a slow wave, a quick one, and bursts. */
function samples(row: Row, since: number) {
	const step = Math.max(30_000, (Date.now() - since) / 120);
	return Array.from({ length: 120 }, (_, at) => {
		const wave = Math.sin(at / 9 + row.vcpus) + Math.sin(at / 2.3) * 0.4;
		const burst = at % 37 > 31 ? 38 : 0;
		return {
			timestamp: new Date(since + at * step).toISOString(),
			cpuUsedPct: Math.min(100, Math.max(2, 24 + wave * 13 + burst)),
			cpuCount: row.vcpus,
			memUsed: row.memGiB * GIB * (0.52 + 0.08 * Math.sin(at / 21)),
			memTotal: row.memGiB * GIB,
			diskUsed: row.diskGiB * GIB * 0.41,
			diskTotal: row.diskGiB * GIB,
			netInBytesPerSec: Math.max(0, 220_000 + wave * 140_000),
			netOutBytesPerSec: Math.max(0, 90_000 + wave * 60_000),
		};
	});
}

const CONSOLE = [
	"[    0.000000] Linux version 6.18.60-instabox",
	"[    0.412113] systemd[1]: Detected virtualization firecracker.",
	"[    1.093127] systemd[1]: Started ssh.service - OpenBSD Secure Shell server.",
	"[    1.402876] systemd[1]: Reached target multi-user.target - Multi-User System.",
	"dev login: ",
].join("\n");

const FILES: Readonly<Record<string, readonly (readonly [string, "dir" | "file", number])[]>> = {
	"/": [
		["data", "dir", 4096],
		["etc", "dir", 4096],
		["home", "dir", 4096],
	],
	"/data": [["workspace", "dir", 4096]],
	"/data/workspace": [
		["README.md", "file", 88],
		["package.json", "file", 61],
		["src", "dir", 4096],
	],
	"/data/workspace/src": [["server.ts", "file", 74]],
	"/etc": [["hostname", "file", 12]],
	"/home": [["dev", "dir", 4096]],
	"/home/dev": [],
};

const CONTENT: Readonly<Record<string, string>> = {
	"/data/workspace/README.md": "# Checkout\n\nThe API behind the cart. Run `pnpm dev`, then open port 3000.\n",
	"/data/workspace/package.json": '{\n\t"name": "checkout-api",\n\t"type": "module"\n}\n',
	"/data/workspace/src/server.ts": 'import { serve } from "./http.ts";\n\nawait serve({ port: 3000 });\n',
	"/etc/hostname": "checkout\n",
};

/** A new demo account: its changes last as long as the server's object. */
export function demoApi(): Send {
	let machines = rows();
	const org = demoOrg(ORG);
	const box = demoBox();
	let snapshots = [
		{
			id: "sn_demo_base",
			name: "base-node26",
			machine: "m_demo_checkout_api",
			template: "universal",
			gib: 11.4,
			age: 6,
		},
		{
			id: "sn_demo_agents",
			name: "agent-warm",
			machine: "m_demo_agent_docs_2",
			template: "agent-browser",
			gib: 18.2,
			age: 2,
		},
		{
			id: "sn_demo_db",
			name: "staging-db-before-migration",
			machine: "m_demo_staging_db",
			template: "universal",
			gib: 42.7,
			age: 12,
		},
	];
	let ports = [
		{ machine: "m_demo_checkout_api", port: 3000, name: "api", access: "public" },
		{ machine: "m_demo_checkout_web", port: 5173, name: "web", access: "public" },
		{ machine: "m_demo_agent_refactor_7", port: 9229, name: "inspector", access: "private" },
	];
	const portJson = ({ machine: id, port, name, access }: (typeof ports)[number]) => ({
		id: `p_${id}_${port}`,
		machineId: id,
		port,
		name,
		access,
		protocol: "http",
		url: `https://${name}-${port}.demo.invalid`,
		createdAt: ago(3 * DAY),
	});
	const operation = (row: Row, type: string) => ({
		id: `op_${row.id}`,
		machineId: row.id,
		type,
		state: "succeeded",
		error: null,
		createdAt: ago(0),
		updatedAt: ago(0),
	});
	const NEXT: Readonly<Record<string, string>> = {
		start: "running",
		resume: "running",
		suspend: "suspended",
		stop: "stopped",
	};
	return async (request) => {
		const url = new URL(request.url);
		const [, version, kind, id, part, last] = url.pathname.split("/").map(decodeURIComponent);
		if (version !== "v1") return no(404, "not_found", "no such path");
		const { method } = request;
		const row = kind === "machines" ? machines.find((one) => one.id === id) : undefined;
		switch (`${method} ${kind}${id === undefined ? "" : "/*"}${part === undefined ? "" : `/${part}`}`) {
			case "GET me":
				return Response.json({ userId: 0, login: "demo", email: "demo@example.invalid" });
			case "GET orgs":
				return Response.json({ orgs: [{ id: ORG, name: "Demo workspace", tier: "team", kind: "workspace" }] });
			case "GET machines":
				return Response.json({ machines: machines.map(machine) });
			case "GET ports":
				return Response.json({ ports: ports.map(portJson) });
			case "GET snapshots":
				return Response.json({
					snapshots: snapshots.map((one) => ({
						id: one.id,
						name: one.name,
						orgId: ORG,
						sourceMachineId: one.machine,
						template: { id: one.template },
						rootSizeBytes: one.gib * GIB,
						createdAt: ago(one.age * DAY),
						status: "ready",
					})),
				});
			case "DELETE snapshots/*":
				if (request.headers.get("x-confirm-delete") !== id)
					return no(400, "delete_confirmation_required", "name the snapshot to delete it");
				snapshots = snapshots.filter((one) => one.id !== id);
				return new Response(null, { status: 204 });
			case "GET usage":
				return Response.json(usage());
			case "GET usage/*":
				return Response.json({ machines: machines.map(used), from: ago(21 * DAY), to: ago(0) });
		}
		const body =
			method === "GET" || method === "DELETE" ? {} : record(JSON.parse((await request.clone().text()) || "{}"));
		if (kind === "machines" && id === undefined && method === "POST") {
			const made = newRow(body, machines.length);
			machines = [made, ...machines];
			return Response.json(operation(made, "create"), { status: 202 });
		}
		if (row === undefined) return org(method, url, body) ?? no(404, "not_found", "no such path");
		const inBox = box(method, url, body, row);
		if (inBox !== undefined) return inBox;
		switch (`${method} ${part ?? ""}`) {
			case "GET ":
				return Response.json(machine(row));
			case "PATCH ": {
				const { name, vcpus, memMiB, persistentDiskGiB, ...change } = body;
				if (typeof name === "string") row.name = name;
				if (typeof vcpus === "number") row.vcpus = vcpus;
				if (typeof memMiB === "number") row.memGiB = memMiB / 1024;
				if (typeof persistentDiskGiB === "number") row.diskGiB = persistentDiskGiB;
				row.more = { ...row.more, ...change };
				return Response.json(machine(row));
			}
			case "DELETE ":
				if (request.headers.get("x-confirm-delete") !== id)
					return no(400, "delete_confirmation_required", "name the machine to delete it");
				machines = machines.filter((one) => one !== row);
				ports = ports.filter((one) => one.machine !== id);
				return Response.json(operation(row, "delete"), { status: 202 });
			case "GET metrics":
				return Response.json({ metrics: samples(row, Date.parse(url.searchParams.get("since") ?? ago(HOUR))) });
			case "GET logs":
				return Response.json({
					machineId: row.id,
					state: row.state,
					console: CONSOLE,
					cursor: 1,
					operations: [operation(row, row.state === "running" ? "start" : "stop")],
				});
			case "GET files": {
				const path = url.searchParams.get("path") ?? "/";
				const at = { path, size: 0, mode: "0644", modTime: ago(DAY) };
				const entries = FILES[path];
				if (entries !== undefined)
					return Response.json({
						...at,
						type: "dir",
						entries: entries.map(([name, type, size]) => ({ name, type, size, mode: "0644", modTime: ago(DAY) })),
					});
				const content = CONTENT[path];
				return content === undefined
					? no(404, "not_found", `${path} is not there`)
					: Response.json({ ...at, type: "file", size: content.length, content });
			}
			case "DELETE ports":
				ports = ports.filter((one) => one.machine !== id || one.port !== Number(last));
				return new Response(null, { status: 204 });
			case "POST ports": {
				const port = Number(body.port);
				const access = body.access === "private" ? "private" : "public";
				const made = { machine: row.id, port, name: text(body.name) || "app", access };
				ports = [...ports.filter((one) => one.machine !== row.id || one.port !== port), made];
				const json = portJson(made);
				return Response.json(
					access === "private" ? { ...json, token: "demo", tokenUrl: `${json.url}/?_token=demo` } : json,
					{ status: 201 },
				);
			}
			case "POST fork": {
				const made = newRow({ ...body, vcpus: row.vcpus, memMiB: row.memGiB * 1024 }, machines.length);
				made.template = row.template;
				made.labels = { ...row.labels, "instabox-fork-of": row.id };
				machines = [made, ...machines];
				return Response.json(operation(made, "create"), { status: 202 });
			}
			case "POST restore":
				Object.assign(row, { state: "running", changed: 0 });
				return Response.json(operation(row, "restore"), { status: 202 });
			case "POST snapshots": {
				const name = text(body.name);
				snapshots = [
					{ id: `sn_demo_${Date.now()}`, name, machine: row.id, template: row.template, gib: 9.8, age: 0 },
					...snapshots,
				];
				return Response.json({ id: "sn_demo_new" }, { status: 202 });
			}
			default: {
				const next = method === "POST" ? NEXT[part ?? ""] : undefined;
				if (next === undefined) return no(404, "not_found", "no such path");
				const { lastError: _gone, ...more } = row.more ?? {};
				Object.assign(row, { state: next, changed: 0, more });
				return Response.json(operation(row, part!), { status: 202 });
			}
		}
	};

	function usage() {
		const all = machines.map(used);
		const sum = (of: (one: ReturnType<typeof used>) => number) => all.reduce((total, one) => total + of(one), 0);
		const compute = sum((one) => one.computeUSD);
		const storageUSD = sum((one) => one.diskUSD);
		const egressUSD = sum((one) => one.egressUSD);
		const costUSD = compute + storageUSD + egressUSD;
		return {
			computedAt: ago(0),
			storedBytes: snapshots.reduce((total, one) => total + one.gib * GIB, 0),
			machines: machines.length,
			snapshots: snapshots.length,
			cost: {
				periodStart: ago(21 * DAY),
				periodEnd: ago(-9 * DAY),
				machines: machines.length,
				running: machines.filter((one) => one.state === "running").length,
				snapshots: snapshots.length,
				vcpuHours: sum((one) => one.vcpuSeconds) / 3600,
				memGiBHours: sum((one) => one.memGiBSeconds) / 3600,
				egressGiB: sum((one) => one.egressBytes) / GIB,
				vcpuUSD: compute * 0.7,
				memUSD: compute * 0.3,
				storageUSD,
				egressUSD,
				costUSD,
				allowanceUSD: 150,
				remainingUSD: Math.max(0, 150 - costUSD),
			},
		};
	}
}

/** A machine made just now, of what a create asks for. */
function newRow(asked: Readonly<Record<string, unknown>>, count: number): Row {
	const vcpus = Number(asked.vcpus ?? 4);
	const memGiB = Number(asked.memMiB ?? 8192) / 1024;
	const more: Record<string, unknown> = { createdAt: ago(0) };
	for (const key of ["autoSuspendAfterSeconds", "maxRunMinutes", "networkPolicy"])
		if (asked[key] !== undefined) more[key] = asked[key];
	return {
		id: `m_demo_new_${count}_${Date.now().toString(36)}`,
		name: text(asked.name) || `sandbox-${count + 1}`,
		state: "running",
		template: text(asked.templateId) || "universal",
		vcpus,
		memGiB,
		diskGiB: 40,
		labels: Object.fromEntries(Object.entries(record(asked.metadata)).map(([key, value]) => [key, String(value)])),
		rate: vcpus * 0.021 + memGiB * 0.0046,
		hours: 0,
		changed: 0,
		more,
	};
}

export function no(status: number, code: string, message: string): Response {
	return Response.json({ error: { code, message, requestId: "", retryable: false, operationId: null } }, { status });
}
