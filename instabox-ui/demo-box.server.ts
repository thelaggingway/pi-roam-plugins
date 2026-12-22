// What the demo account answers from inside a machine: commands, processes, disk, Secrets, SSH commands.

import { list, record, text } from "../shared/json.ts";
import type { Row } from "./demo.server.ts";

const GIB = 1024 ** 3;
type Said = { exitCode: number; stdout: string; stderr: string };
type Body = Readonly<Record<string, unknown>>;

export function demoBox() {
	const ran = new Map<string, Record<string, unknown>[]>();
	const picked = new Map<string, { secrets: unknown; envSecrets: string[]; directSecrets: unknown[] }>();
	const identities = new Map<string, string[]>();
	const tokens = new Map<string, Record<string, unknown>[]>();
	const at = () => new Date().toISOString();
	return (method: string, url: URL, body: Body, row: Row): Response | undefined => {
		const [, , , , part, last] = url.pathname.split("/").map(decodeURIComponent);
		switch (`${method} ${part ?? ""}${last === undefined ? "" : "/*"}`) {
			case "POST exec": {
				const said = answerTo(text(body.cmd), row);
				const id = `x_${Date.now().toString(36)}`;
				const one = {
					id,
					machineId: row.id,
					command: text(body.cmd),
					startedAt: at(),
					endedAt: at(),
					durationMs: 42,
					status: "exited",
					...said,
				};
				ran.set(row.id, [one, ...(ran.get(row.id) ?? [])]);
				return Response.json({ ...said, timedOut: false, truncated: false });
			}
			case "GET history":
				return Response.json({
					commands: (ran.get(row.id) ?? []).map(({ stdout: _out, stderr: _err, ...one }) => one),
				});
			case "GET history/*":
				return Response.json((ran.get(row.id) ?? []).find((one) => one.id === last) ?? {});
			case "GET processes":
				return Response.json({
					capturedAt: at(),
					live: true,
					processes: PROCESSES.map(([pid, user, cpuPercent, memPercent, elapsedSeconds, command]) => ({
						pid,
						ppid: 1,
						user,
						cpuPercent,
						memPercent,
						elapsedSeconds,
						command,
					})),
				});
			case "GET disk":
				return Response.json({
					measuredAt: at(),
					filesystems: [
						{
							mount: "/data",
							sizeBytes: row.diskGiB * GIB,
							usedBytes: row.diskGiB * GIB * 0.41,
							usedPct: 41,
							level: "ok",
						},
						{ mount: "/", sizeBytes: 20 * GIB, usedBytes: 16.6 * GIB, usedPct: 83, level: "high" },
					],
				});
			case "GET secrets":
				return Response.json(chosen(row.id));
			case "PATCH secrets":
				picked.set(row.id, { ...chosen(row.id), ...body } as ReturnType<typeof chosen>);
				return Response.json(chosen(row.id));
			case "POST secrets":
				return Response.json(chosen(row.id));
			case "GET identities":
				return Response.json({ identities: identities.get(row.id) ?? [], state: "active" });
			case "PUT identities":
				identities.set(row.id, body.identities as string[]);
				return Response.json({ identities: body.identities, state: "pending" });
			case "GET ssh-tokens":
				return Response.json({ tokens: tokens.get(row.id) ?? [] });
			case "POST ssh-tokens": {
				const ttl = Number(body.ttlSeconds ?? 604_800);
				const one = {
					id: `st_${Date.now().toString(36)}`,
					name: text(body.name) || "ssh",
					createdAt: at(),
					expiresAt: body.noExpiry === true ? undefined : new Date(Date.now() + ttl * 1000).toISOString(),
				};
				tokens.set(row.id, [one, ...(tokens.get(row.id) ?? [])]);
				return Response.json({ ...one, command: "ssh demo-token@ssh.demo.invalid", token: "demo-token" });
			}
			case "DELETE ssh-tokens/*":
				tokens.set(
					row.id,
					(tokens.get(row.id) ?? []).filter((one) => one.id !== last),
				);
				return new Response(null, { status: 204 });
			case "DELETE ssh-tokens":
				tokens.delete(row.id);
				return new Response(null, { status: 204 });
			case "GET connection-info":
				return Response.json({
					host: "ssh.demo.invalid",
					port: 22,
					username: "dev",
					capabilities: ["pty", "exec"],
				});
			default:
				return undefined;
		}
	};

	function chosen(id: string) {
		const now = picked.get(id) ?? { secrets: ["ANTHROPIC_API_KEY"], envSecrets: [], directSecrets: [] };
		const names = Array.isArray(now.secrets) ? now.secrets : [];
		return {
			...now,
			proxy: { state: "applied" },
			guest: { state: now.envSecrets.length + list(now.directSecrets).length > 0 ? "applied" : "inactive" },
			usage: names.map((name, at) => ({ name, requests: 214 - at * 90, denied: 0 })),
		};
	}
}

const PROCESSES = [
	[812, "dev", 31.4, 9.2, 5821, "node --watch src/server.ts"],
	[1140, "dev", 12.8, 4.1, 912, "claude"],
	[655, "postgres", 2.1, 3.3, 90_210, "postgres: writer process"],
	[402, "root", 0.3, 0.4, 90_300, "/usr/sbin/sshd -D"],
	[1, "root", 0, 0.2, 90_310, "/sbin/init"],
] as const;

function answerTo(command: string, row: Row): Said {
	const said = (stdout: string): Said => ({ exitCode: 0, stdout, stderr: "" });
	const known = record({
		"uname -a": `Linux instabox-${row.name} 6.18.60-instabox x86_64 GNU/Linux\n`,
		whoami: "dev\n",
		pwd: "/data/home\n",
		nproc: `${row.vcpus}\n`,
		uptime: " 09:41:00 up 1 day, 1 user, load average: 0.42, 0.37, 0.31\n",
		"ls /data/workspace": "README.md\npackage.json\nsrc\n",
	})[command.trim()];
	return typeof known === "string"
		? said(known)
		: said(`(demo) ${row.name} would run: ${command}\nSign in to run it on a real machine.\n`);
}
