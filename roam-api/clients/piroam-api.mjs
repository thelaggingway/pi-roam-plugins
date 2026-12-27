#!/usr/bin/env node
// Zero-dependency CLI for the Pi Roam v1 Orchestration API (`/x/roam-api/v1`).
// Usage:
//   PIROAM_API_URL=https://roam.example.org PIROAM_API_KEY=piroam_... node roam-api/clients/piroam-api.mjs <command> ...

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeBaseUrl, RoamApiClient, RoamApiError } from "./http-client.mjs";

function parseFlags(argv) {
	const pos = [];
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const token = argv[i];
		if (!token.startsWith("--")) {
			pos.push(token);
			continue;
		}
		const eq = token.indexOf("=");
		if (eq !== -1) {
			const k = token.slice(2, eq);
			const v = token.slice(eq + 1);
			appendFlag(flags, k, v);
		} else {
			const k = token.slice(2);
			const next = argv[i + 1];
			if (next !== undefined && !next.startsWith("--")) {
				appendFlag(flags, k, next);
				i++;
			} else {
				appendFlag(flags, k, true);
			}
		}
	}
	return { pos, flags };
}

function appendFlag(flags, key, value) {
	if (key in flags) {
		flags[key] = Array.isArray(flags[key]) ? [...flags[key], value] : [flags[key], value];
	} else {
		flags[key] = value;
	}
}

function asArray(val) {
	if (val === undefined || val === null) return undefined;
	if (Array.isArray(val)) return val.flatMap((v) => String(v).split(",")).filter(Boolean);
	return String(val)
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

function asBool(val) {
	if (val === undefined) return undefined;
	if (typeof val === "boolean") return val;
	return val === "true" || val === "1" || val === "yes";
}

function asNum(val) {
	if (val === undefined) return undefined;
	const n = Number(val);
	return Number.isFinite(n) ? n : undefined;
}

function parseJsonFlag(val, name) {
	if (val === undefined) return undefined;
	try {
		return JSON.parse(String(val));
	} catch {
		throw new RoamApiError(`Invalid JSON for --${name}`, { code: "invalid_flag" });
	}
}

const HELP = `roam (piroam-api) — Pi Roam v1 Orchestration CLI

Environment:
  PIROAM_LOCAL_SOCKET  Zero-key local host Unix socket (set automatically inside Local tools ACP sessions)
  PIROAM_API_URL       Pi Roam base URL (e.g. https://roam.example.org or http://127.0.0.1:8799)
  PIROAM_API_KEY       Scoped key minted in Settings -> API (v1); never written by the CLI
  Roam Secrets: run with the saved secret named PIROAM_API_KEY and a configured host.

Commands:
  config set-url <origin>                       Save only an HTTPS origin (HTTP allowed for loopback)
  config url                                    Display the saved origin
  capabilities                                  Show key scopes, integrations & endpoint catalog
  workspaces | projects | machines              List workspaces, projects, or machines
  models [--provider ID]                        List providers, models & reasoning levels
  presets                                       List saved Composer @presets

  threads list [--status S] [--project ID] [--group G] [--label L] [--search Q] [--parent ID] [--limit N]
  threads create --folder PATH [--name N] [--machine ID] [--workspace ID] [--provider P --model M] [--thinking L] [--preset P] [--prompt TEXT] [--group G] [--labels a,b] [--parent ID] [--guardrail PRESET] [--auto-continue]
  threads get <id>                              Inspect thread status, model & triage
  threads rename <id> --name NAME               Rename a thread
  threads status <id>                           Live run/idle/waiting state
  threads transcript <id> [--limit N]           Read conversation transcript entries
  threads export <id> [--format md|html]        Export thread transcript
  threads send <id> --prompt TEXT [--delivery send|steer|followUp] [--request-id ID]
  threads stop <id>                             Abort active run
  threads model <id> [--provider P] [--model M] [--thinking L] [--preset P]
  threads location <id> --folder PATH [--machine ID]
  threads compaction <id> --threshold N|null    Set or clear compaction threshold
  threads compact <id>                          Trigger manual compaction
  threads auto-continue <id> [--enabled true|false] [--max-retries N] [--delay-ms N]
  threads guardrails <id> [--enabled true|false] [--preset ID] [--locked true|false]
  threads checkpoints <id>                      List per-turn git-object checkpoints
  threads stats <id>                            Thread token/cost/TTFT/TPS stats
  threads events <id> [--timeout-ms N]          Long-poll for status change

  acp providers                                 List ACP providers & cached models
  acp list                                      List ACP sessions
  acp create --provider ID --folder PATH [--model M] [--thought-level L] [--mode M] [--prompt TEXT]
  acp get <id>                                  Inspect ACP session & transcript
  acp prompt <id> --prompt TEXT                 Send prompt to ACP session
  acp stop <id> | resume <id> | fork <id>       Operate ACP session
  acp config <id> [--model M] [--thought-level L] [--mode M]

  triage groups                                 List groups
  triage group-create --name NAME [--color HEX] Create group
  triage group-update <id> [--name N] [--color C]
  triage group-delete <id>                      Delete group (threads remain)
  triage labels                                 List labels in use
  triage set-group <threadId> --group ID|null   Assign/remove group
  triage set-labels <threadId> [--add a,b] [--remove c] [--set a,b]
  triage settle <threadId> [--unsettle]         Settle or unsettle thread
  triage snooze <threadId> --until EPOCH_MS|0   Snooze until epochMs or wake (0)
  triage pin <threadId> [--unpin]               Pin or unpin thread
  triage unread <threadId> [--read]             Mark unread or read
  triage parent <threadId> --parent ID|null     Nest or unnest thread
  triage pulls <threadId>                       Read PR status pills

  automations list                              List automations (Sydney & IST times)
  automations create --json '{...}'             Create automation from JSON spec
  automations get <id>                          Inspect automation + recent runs
  automations update <id> --json '{...}'        Patch automation
  automations delete <id>                       Delete automation
  automations toggle <id> [--enabled true|false]
  automations run <id>                          Trigger automation immediately
  automations runs [--limit N]                  List recent automation runs

  fleet list                                    List InstaBox Fleet VMs
  fleet create --name NAME [--mode dedicated|shared] [--repo URL] [--branch B] [--snapshot S] [--idle-minutes N]
  fleet wake <id> | pause <id>                  Wake or suspend an InstaBox VM

  guardrails presets                            List guardrail presets
  stats summary [--range 24h|7d|30d|90d]        Aggregated spend & usage summary
`;

async function dispatch(client, pos, flags) {
	const [group, sub, arg1] = pos;
	if (!group || group === "help" || flags.help) {
		process.stdout.write(HELP);
		return null;
	}

	switch (group) {
		case "capabilities":
		case "catalog":
			return client.get("/capabilities");
		case "workspaces":
			return client.get("/workspaces");
		case "projects":
			return client.get("/projects");
		case "machines":
			return client.get("/machines");
		case "models":
			return client.get("/models", { query: { provider: flags.provider } });
		case "presets":
			return client.get("/presets");

		case "threads": {
			switch (sub) {
				case "list":
					return client.get("/threads", {
						query: {
							status: flags.status,
							projectId: flags.project ?? flags.projectId,
							machineId: flags.machine ?? flags.machineId,
							group: flags.group,
							label: flags.label,
							parentId: flags.parent ?? flags.parentId,
							search: flags.search,
							limit: flags.limit,
						},
					});
				case "create": {
					const body = {
						name: flags.name,
						folder: flags.folder,
						machineId: flags.machine ?? flags.machineId,
						workspaceId: flags.workspace ?? flags.workspaceId,
						provider: flags.provider,
						model: flags.model,
						thinking: flags.thinking,
						preset: flags.preset,
						prompt: flags.prompt,
						group: flags.group,
						labels: asArray(flags.labels),
						parentId: flags.parent ?? flags.parentId,
						guardrails: flags.guardrail
							? { enabled: true, presetId: String(flags.guardrail) }
							: parseJsonFlag(flags.guardrails, "guardrails"),
						autoContinue: flags["auto-continue"] ? { enabled: true } : undefined,
					};
					return client.post("/threads", body);
				}
				case "get":
					return client.get(`/threads/${encodeURIComponent(arg1)}`);
				case "rename":
					return client.patch(`/threads/${encodeURIComponent(arg1)}`, { name: flags.name });
				case "status":
					return client.get(`/threads/${encodeURIComponent(arg1)}/status`);
				case "transcript":
					return client.get(`/threads/${encodeURIComponent(arg1)}/transcript`, {
						query: { limit: flags.limit, after: flags.after },
					});
				case "export":
					return client.get(`/threads/${encodeURIComponent(arg1)}/export`, {
						query: { format: flags.format ?? "md" },
						expectText: true,
					});
				case "send":
					return client.post(`/threads/${encodeURIComponent(arg1)}/prompts`, {
						prompt: flags.prompt,
						delivery: flags.delivery ?? "send",
						requestId: flags["request-id"],
					});
				case "steer":
					return client.post(`/threads/${encodeURIComponent(arg1)}/prompts`, {
						prompt: flags.prompt,
						delivery: "steer",
						requestId: flags["request-id"],
					});
				case "stop":
					return client.post(`/threads/${encodeURIComponent(arg1)}/stop`, {});
				case "model":
					return client.put(`/threads/${encodeURIComponent(arg1)}/model`, {
						provider: flags.provider,
						model: flags.model,
						thinking: flags.thinking,
						preset: flags.preset,
					});
				case "location":
					return client.put(`/threads/${encodeURIComponent(arg1)}/location`, {
						machineId: flags.machine ?? flags.machineId,
						folder: flags.folder,
					});
				case "compaction":
					return client.put(`/threads/${encodeURIComponent(arg1)}/compaction`, {
						threshold: flags.threshold === "null" ? null : asNum(flags.threshold),
					});
				case "compact":
					return client.post(`/threads/${encodeURIComponent(arg1)}/compact`, {});
				case "auto-continue":
					if (flags.enabled !== undefined || flags["max-retries"] !== undefined) {
						return client.put(`/threads/${encodeURIComponent(arg1)}/auto-continue`, {
							enabled: asBool(flags.enabled) ?? true,
							maxRetries: asNum(flags["max-retries"]),
							delayMs: asNum(flags["delay-ms"]),
						});
					}
					return client.get(`/threads/${encodeURIComponent(arg1)}/auto-continue`);
				case "guardrails":
					if (flags.enabled !== undefined || flags.preset !== undefined || flags.json !== undefined) {
						const body = parseJsonFlag(flags.json, "json") ?? {
							enabled: asBool(flags.enabled) ?? true,
							presetId: flags.preset,
							locked: asBool(flags.locked),
						};
						return client.put(`/threads/${encodeURIComponent(arg1)}/guardrails`, body);
					}
					return client.get(`/threads/${encodeURIComponent(arg1)}/guardrails`);
				case "checkpoints":
					return client.get(`/threads/${encodeURIComponent(arg1)}/checkpoints`);
				case "stats":
					return client.get(`/threads/${encodeURIComponent(arg1)}/stats`);
				case "events":
					return client.get(`/threads/${encodeURIComponent(arg1)}/events`, {
						query: {
							sinceStatus: flags["since-status"],
							timeoutMs: flags["timeout-ms"] ?? 20_000,
						},
						timeoutMs: (asNum(flags["timeout-ms"]) ?? 20_000) + 10_000,
					});
				default:
					throw new RoamApiError(`Unknown threads subcommand: ${sub ?? "(none)"}`, {
						code: "invalid_command",
					});
			}
		}

		case "acp": {
			switch (sub) {
				case "providers":
					return client.get("/acp/providers");
				case "list":
					return client.get("/acp/threads");
				case "create":
					return client.post("/acp/threads", {
						providerId: flags.provider ?? flags.providerId,
						folder: flags.folder,
						name: flags.name,
						model: flags.model,
						thoughtLevel: flags["thought-level"] ?? flags.thoughtLevel,
						mode: flags.mode,
						prompt: flags.prompt,
					});
				case "get":
					return client.get(`/acp/threads/${encodeURIComponent(arg1)}`);
				case "prompt":
					return client.post(`/acp/threads/${encodeURIComponent(arg1)}/prompts`, {
						prompt: flags.prompt,
					});
				case "stop":
					return client.post(`/acp/threads/${encodeURIComponent(arg1)}/stop`, {});
				case "resume":
					return client.post(`/acp/threads/${encodeURIComponent(arg1)}/resume`, {});
				case "fork":
					return client.post(`/acp/threads/${encodeURIComponent(arg1)}/fork`, {});
				case "config":
					return client.put(`/acp/threads/${encodeURIComponent(arg1)}/config`, {
						model: flags.model,
						thoughtLevel: flags["thought-level"] ?? flags.thoughtLevel,
						mode: flags.mode,
						configId: flags["config-id"],
						value: flags.value,
					});
				default:
					throw new RoamApiError(`Unknown acp subcommand: ${sub ?? "(none)"}`, {
						code: "invalid_command",
					});
			}
		}

		case "triage": {
			switch (sub) {
				case "groups":
					return client.get("/triage/groups");
				case "group-create":
					return client.post("/triage/groups", { name: flags.name, color: flags.color });
				case "group-update":
					return client.patch(`/triage/groups/${encodeURIComponent(arg1)}`, {
						name: flags.name,
						color: flags.color,
					});
				case "group-delete":
					return client.delete(`/triage/groups/${encodeURIComponent(arg1)}`);
				case "labels":
					return client.get("/triage/labels");
				case "set-group":
					return client.put(`/threads/${encodeURIComponent(arg1)}/triage/group`, {
						groupId: flags.group === "null" ? null : flags.group,
					});
				case "set-labels":
					return client.patch(`/threads/${encodeURIComponent(arg1)}/triage/labels`, {
						add: asArray(flags.add),
						remove: asArray(flags.remove),
						set: asArray(flags.set),
					});
				case "settle":
					return client.put(`/threads/${encodeURIComponent(arg1)}/triage/settled`, {
						settled: !flags.unsettle,
					});
				case "snooze":
					return client.put(`/threads/${encodeURIComponent(arg1)}/triage/snooze`, {
						until: flags.until === "null" ? null : (asNum(flags.until) ?? 0),
					});
				case "pin":
					return client.put(`/threads/${encodeURIComponent(arg1)}/triage/pinned`, {
						pinned: !flags.unpin,
					});
				case "unread":
					return client.put(`/threads/${encodeURIComponent(arg1)}/triage/unread`, {
						unread: !flags.read,
					});
				case "parent":
					return client.put(`/threads/${encodeURIComponent(arg1)}/triage/parent`, {
						parentId: flags.parent === "null" ? null : flags.parent,
					});
				case "pulls":
					return client.get(`/threads/${encodeURIComponent(arg1)}/pulls`);
				default:
					throw new RoamApiError(`Unknown triage subcommand: ${sub ?? "(none)"}`, {
						code: "invalid_command",
					});
			}
		}

		case "automations": {
			switch (sub) {
				case "list":
					return client.get("/automations");
				case "create":
					return client.post("/automations", parseJsonFlag(flags.json, "json") ?? {});
				case "get":
					return client.get(`/automations/${encodeURIComponent(arg1)}`);
				case "update":
					return client.patch(`/automations/${encodeURIComponent(arg1)}`, parseJsonFlag(flags.json, "json") ?? {});
				case "delete":
					return client.delete(`/automations/${encodeURIComponent(arg1)}`);
				case "toggle":
					return client.post(`/automations/${encodeURIComponent(arg1)}/toggle`, {
						enabled: asBool(flags.enabled),
					});
				case "run":
					return client.post(`/automations/${encodeURIComponent(arg1)}/run`, {});
				case "runs":
					return client.get("/automations/runs", { query: { limit: flags.limit } });
				default:
					throw new RoamApiError(`Unknown automations subcommand: ${sub ?? "(none)"}`, {
						code: "invalid_command",
					});
			}
		}

		case "fleet": {
			switch (sub) {
				case "list":
					return client.get("/fleet/boxes");
				case "create":
					return client.post("/fleet/boxes", {
						name: flags.name,
						mode: flags.mode ?? "dedicated",
						repoUrl: flags.repo,
						branch: flags.branch,
						snapshot: flags.snapshot,
						idleMinutes: asNum(flags["idle-minutes"]),
					});
				case "wake":
					return client.post(`/fleet/boxes/${encodeURIComponent(arg1)}/wake`, {});
				case "pause":
					return client.post(`/fleet/boxes/${encodeURIComponent(arg1)}/pause`, {});
				default:
					throw new RoamApiError(`Unknown fleet subcommand: ${sub ?? "(none)"}`, {
						code: "invalid_command",
					});
			}
		}

		case "guardrails":
			if (sub === "presets") return client.get("/guardrails/presets");
			throw new RoamApiError(`Unknown guardrails subcommand: ${sub ?? "(none)"}`, {
				code: "invalid_command",
			});

		case "stats":
			if (sub === "summary") return client.get("/stats/summary", { query: { range: flags.range } });
			throw new RoamApiError(`Unknown stats subcommand: ${sub ?? "(none)"}`, {
				code: "invalid_command",
			});

		default:
			throw new RoamApiError(`Unknown command: ${group}. Run with --help for usage.`, {
				code: "invalid_command",
			});
	}
}

// Only an origin belongs in the CLI profile, never a token or executable helper.
const profile = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "roam");
const originPath = join(profile, "origin");
function origin(value) {
	let url;
	try {
		url = new URL(value);
	} catch {
		/* reject without echoing input */
	}
	if (
		!url ||
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash ||
		!["https:", "http:"].includes(url.protocol)
	)
		throw new RoamApiError("Expected a Pi Roam origin without credentials, path, query or fragment.", {
			code: "invalid_url",
		});
	normalizeBaseUrl(url.origin);
	return url.origin;
}
async function savedOrigin() {
	try {
		return origin((await readFile(originPath, "utf8")).trim());
	} catch (error) {
		if (error.code === "ENOENT")
			throw new RoamApiError("Set PIROAM_API_URL or run roam config set-url <origin>.", { code: "missing_url" });
		throw error;
	}
}

async function main() {
	const { pos, flags } = parseFlags(process.argv.slice(2));
	if (pos.length === 0 || pos[0] === "help" || flags.help) {
		process.stdout.write(HELP);
		return;
	}
	if (pos[0] === "config") {
		if (pos[1] === "set-url" && pos.length === 3) {
			const host = origin(pos[2]);
			await mkdir(profile, { recursive: true, mode: 0o700 });
			await writeFile(originPath, `${host}\n`, { mode: 0o600 });
		} else if (pos[1] !== "url" || pos.length !== 2)
			throw new RoamApiError("Use config url or config set-url <origin>", { code: "invalid_command" });
		process.stdout.write(`${await savedOrigin()}\n`);
		return;
	}
	const vaultKey = process.env.ROAM_SECRET_PIROAM_API_KEY;
	if (vaultKey && (flags.url !== undefined || process.env.PIROAM_API_URL || process.env.PIROAM_API_KEY))
		throw new RoamApiError("Use the saved origin alone with Roam Secrets; remove URL and key overrides.", {
			code: "ambiguous_profile",
		});
	const localSocket = process.env.PIROAM_LOCAL_SOCKET?.trim();
	const useLocalSocket =
		Boolean(localSocket) &&
		flags.url === undefined &&
		!process.env.PIROAM_API_URL &&
		!process.env.PIROAM_API_KEY &&
		!vaultKey;
	const client = useLocalSocket
		? new RoamApiClient({ socketPath: localSocket })
		: new RoamApiClient({
				baseUrl: flags.url ?? process.env.PIROAM_API_URL ?? (await savedOrigin()),
				apiKey: vaultKey ?? process.env.PIROAM_API_KEY,
			});
	const result = await dispatch(client, pos, flags);
	if (result === null || result === undefined) return;
	if (typeof result === "string") {
		process.stdout.write(result.endsWith("\n") ? result : `${result}\n`);
	} else {
		process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
	}
}

main().catch((err) => {
	const payload =
		err instanceof RoamApiError
			? { error: { code: err.code, status: err.status, message: err.message } }
			: { error: { code: "cli_error", message: err instanceof Error ? err.message : String(err) } };
	process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
	process.exitCode = 1;
});
