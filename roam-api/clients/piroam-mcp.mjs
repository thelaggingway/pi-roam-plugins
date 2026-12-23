#!/usr/bin/env node
// Zero-dependency stdio MCP server (JSON-RPC 2.0) wrapping the Pi Roam v1 API (`/x/roam-api/v1`).
// Dynamically filters its advertised tool list against `GET /capabilities` so a read-only API key
// only exposes read tools, and an orchestrator key exposes the full non-destructive orchestration surface.
//
// Env:
//   PIROAM_API_URL  e.g. https://piroam.laggingway.com
//   PIROAM_API_KEY  e.g. piroam_...

import { createInterface } from "node:readline";
import { RoamApiClient } from "./http-client.mjs";

const SERVER_INFO = {
	name: "piroam-api",
	version: "1.0.0",
};

const MCP_TOOLS = [
	{
		name: "piroam_capabilities",
		scope: "catalog:read",
		description: "Inspect key scopes, enabled Pi Roam integrations, and available v1 endpoints.",
		inputSchema: { type: "object", properties: {} },
		run: (c) => c.get("/capabilities"),
	},
	{
		name: "piroam_list_catalog",
		scope: "catalog:read",
		description: "List workspaces, projects, machines, models (with reasoning levels), or saved Composer @presets.",
		inputSchema: {
			type: "object",
			properties: {
				kind: {
					type: "string",
					enum: ["workspaces", "projects", "machines", "models", "presets"],
				},
				provider: { type: "string", description: "Optional provider filter when kind=models" },
			},
			required: ["kind"],
		},
		run: (c, a) => {
			if (a.kind === "models") return c.get("/models", { query: { provider: a.provider } });
			return c.get(`/${a.kind}`);
		},
	},
	{
		name: "piroam_list_threads",
		scope: "threads:read",
		description:
			"List Pi Roam threads with Ascend filters (status, projectId, machineId, group, label, parentId, search).",
		inputSchema: {
			type: "object",
			properties: {
				status: { type: "string" },
				projectId: { type: "string" },
				machineId: { type: "string" },
				group: { type: "string" },
				label: { type: "string" },
				parentId: { type: "string" },
				search: { type: "string" },
				limit: { type: "number" },
			},
		},
		run: (c, a) => c.get("/threads", { query: a }),
	},
	{
		name: "piroam_create_thread",
		scope: "threads:create",
		description:
			"Create a new Pi Roam thread with provider/model/thinking (or preset), machine/folder, optional initial prompt, group, labels, parent, guardrails, and auto-continue.",
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string" },
				folder: { type: "string" },
				machineId: { type: "string" },
				workspaceId: { type: "string" },
				provider: { type: "string" },
				model: { type: "string" },
				thinking: { type: "string" },
				preset: { type: "string" },
				prompt: { type: "string" },
				group: { type: "string" },
				labels: { type: "array", items: { type: "string" } },
				parentId: { type: "string" },
				guardrails: { type: "object" },
				autoContinue: { type: "object" },
			},
		},
		run: (c, a) => c.post("/threads", a),
	},
	{
		name: "piroam_get_thread",
		scope: "threads:read",
		description: "Inspect a thread's metadata, live status, model/thinking, and triage state.",
		inputSchema: {
			type: "object",
			properties: { threadId: { type: "string" } },
			required: ["threadId"],
		},
		run: (c, a) => c.get(`/threads/${encodeURIComponent(a.threadId)}`),
	},
	{
		name: "piroam_read_transcript",
		scope: "transcripts:read",
		description: "Read transcript entries or export a thread as Markdown/HTML.",
		inputSchema: {
			type: "object",
			properties: {
				threadId: { type: "string" },
				limit: { type: "number" },
				format: { type: "string", enum: ["json", "md", "html"] },
			},
			required: ["threadId"],
		},
		run: (c, a) => {
			if (a.format === "md" || a.format === "html") {
				return c.get(`/threads/${encodeURIComponent(a.threadId)}/export`, {
					query: { format: a.format },
					expectText: true,
				});
			}
			return c.get(`/threads/${encodeURIComponent(a.threadId)}/transcript`, {
				query: { limit: a.limit },
			});
		},
	},
	{
		name: "piroam_send_prompt",
		scope: "prompts:send",
		description: "Send, steer, or queue a follow-up prompt on a Pi Roam thread.",
		inputSchema: {
			type: "object",
			properties: {
				threadId: { type: "string" },
				prompt: { type: "string" },
				delivery: { type: "string", enum: ["send", "steer", "followUp"] },
				requestId: { type: "string" },
			},
			required: ["threadId", "prompt"],
		},
		run: (c, a) =>
			c.post(`/threads/${encodeURIComponent(a.threadId)}/prompts`, {
				prompt: a.prompt,
				delivery: a.delivery ?? "send",
				requestId: a.requestId,
			}),
	},
	{
		name: "piroam_stop_thread",
		scope: "runs:stop",
		description: "Abort the currently running turn on a Pi Roam thread.",
		inputSchema: {
			type: "object",
			properties: { threadId: { type: "string" } },
			required: ["threadId"],
		},
		run: (c, a) => c.post(`/threads/${encodeURIComponent(a.threadId)}/stop`, {}),
	},
	{
		name: "piroam_configure_thread",
		scope: "threads:configure",
		description:
			"Rename a thread, switch provider/model/thinking (or preset), change location, set compaction, trigger manual compaction, or toggle auto-continue.",
		inputSchema: {
			type: "object",
			properties: {
				threadId: { type: "string" },
				action: {
					type: "string",
					enum: ["rename", "model", "location", "compaction", "compact", "auto-continue"],
				},
				payload: { type: "object" },
			},
			required: ["threadId", "action"],
		},
		run: (c, a) => {
			const id = encodeURIComponent(a.threadId);
			const p = a.payload ?? {};
			switch (a.action) {
				case "rename":
					return c.patch(`/threads/${id}`, p);
				case "model":
					return c.put(`/threads/${id}/model`, p);
				case "location":
					return c.put(`/threads/${id}/location`, p);
				case "compaction":
					return c.put(`/threads/${id}/compaction`, p);
				case "compact":
					return c.post(`/threads/${id}/compact`, {});
				case "auto-continue":
					return c.put(`/threads/${id}/auto-continue`, p);
				default:
					throw new Error(`Unsupported action: ${a.action}`);
			}
		},
	},
	{
		name: "piroam_wait_thread_event",
		scope: "threads:read",
		description: "Bounded long-poll waiting for a thread's run status to change.",
		inputSchema: {
			type: "object",
			properties: {
				threadId: { type: "string" },
				sinceStatus: { type: "string" },
				timeoutMs: { type: "number" },
			},
			required: ["threadId"],
		},
		run: (c, a) =>
			c.get(`/threads/${encodeURIComponent(a.threadId)}/events`, {
				query: { sinceStatus: a.sinceStatus, timeoutMs: a.timeoutMs ?? 20_000 },
				timeoutMs: (a.timeoutMs ?? 20_000) + 10_000,
			}),
	},
	{
		name: "piroam_acp_list",
		scope: "acp:read",
		description: "List ACP providers (Antigravity, Mistral Vibe) or ACP sessions.",
		inputSchema: {
			type: "object",
			properties: {
				kind: { type: "string", enum: ["providers", "threads", "thread"] },
				threadId: { type: "string" },
			},
			required: ["kind"],
		},
		run: (c, a) => {
			if (a.kind === "providers") return c.get("/acp/providers");
			if (a.kind === "thread") return c.get(`/acp/threads/${encodeURIComponent(a.threadId)}`);
			return c.get("/acp/threads");
		},
	},
	{
		name: "piroam_acp_operate",
		scope: "acp:operate",
		description: "Create, prompt, stop, resume, fork, or reconfigure (model, thoughtLevel, mode) an ACP thread.",
		inputSchema: {
			type: "object",
			properties: {
				action: { type: "string", enum: ["create", "prompt", "stop", "resume", "fork", "config"] },
				threadId: { type: "string" },
				payload: { type: "object" },
			},
			required: ["action"],
		},
		run: (c, a) => {
			const p = a.payload ?? {};
			if (a.action === "create") return c.post("/acp/threads", p);
			const id = encodeURIComponent(a.threadId);
			if (a.action === "prompt") return c.post(`/acp/threads/${id}/prompts`, p);
			if (a.action === "config") return c.put(`/acp/threads/${id}/config`, p);
			return c.post(`/acp/threads/${id}/${a.action}`, {});
		},
	},
	{
		name: "piroam_triage_read",
		scope: "triage:read",
		description: "List Ascend groups or all labels currently used across threads.",
		inputSchema: {
			type: "object",
			properties: { kind: { type: "string", enum: ["groups", "labels"] } },
			required: ["kind"],
		},
		run: (c, a) => c.get(`/triage/${a.kind}`),
	},
	{
		name: "piroam_triage_write",
		scope: "triage:write",
		description:
			"Manage groups (create/update/delete) or organize any Pi/ACP thread (group, labels, settled, snooze, pinned, unread, parent).",
		inputSchema: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [
						"group_create",
						"group_update",
						"group_delete",
						"set_group",
						"set_labels",
						"set_settled",
						"set_snooze",
						"set_pinned",
						"set_unread",
						"set_parent",
					],
				},
				id: { type: "string", description: "groupId or threadId depending on action" },
				payload: { type: "object" },
			},
			required: ["action"],
		},
		run: (c, a) => {
			const p = a.payload ?? {};
			const id = a.id ? encodeURIComponent(a.id) : "";
			switch (a.action) {
				case "group_create":
					return c.post("/triage/groups", p);
				case "group_update":
					return c.patch(`/triage/groups/${id}`, p);
				case "group_delete":
					return c.delete(`/triage/groups/${id}`);
				case "set_group":
					return c.put(`/threads/${id}/triage/group`, p);
				case "set_labels":
					return c.patch(`/threads/${id}/triage/labels`, p);
				case "set_settled":
					return c.put(`/threads/${id}/triage/settled`, p);
				case "set_snooze":
					return c.put(`/threads/${id}/triage/snooze`, p);
				case "set_pinned":
					return c.put(`/threads/${id}/triage/pinned`, p);
				case "set_unread":
					return c.put(`/threads/${id}/triage/unread`, p);
				case "set_parent":
					return c.put(`/threads/${id}/triage/parent`, p);
				default:
					throw new Error(`Unsupported triage action: ${a.action}`);
			}
		},
	},
	{
		name: "piroam_automations_read",
		scope: "automations:read",
		description: "List scheduled automations (with Sydney & IST times), inspect one automation, or list recent runs.",
		inputSchema: {
			type: "object",
			properties: {
				kind: { type: "string", enum: ["list", "get", "runs"] },
				automationId: { type: "string" },
				limit: { type: "number" },
			},
			required: ["kind"],
		},
		run: (c, a) => {
			if (a.kind === "get") return c.get(`/automations/${encodeURIComponent(a.automationId)}`);
			if (a.kind === "runs") return c.get("/automations/runs", { query: { limit: a.limit } });
			return c.get("/automations");
		},
	},
	{
		name: "piroam_automations_write",
		scope: "automations:write",
		description: "Create, update, pause/resume, or delete a scheduled automation.",
		inputSchema: {
			type: "object",
			properties: {
				action: { type: "string", enum: ["create", "update", "delete", "toggle"] },
				automationId: { type: "string" },
				payload: { type: "object" },
			},
			required: ["action"],
		},
		run: (c, a) => {
			const p = a.payload ?? {};
			if (a.action === "create") return c.post("/automations", p);
			const id = encodeURIComponent(a.automationId);
			if (a.action === "update") return c.patch(`/automations/${id}`, p);
			if (a.action === "delete") return c.delete(`/automations/${id}`);
			if (a.action === "toggle") return c.post(`/automations/${id}/toggle`, p);
			throw new Error(`Unsupported automation action: ${a.action}`);
		},
	},
	{
		name: "piroam_automations_run",
		scope: "automations:run",
		description: "Trigger a scheduled automation immediately.",
		inputSchema: {
			type: "object",
			properties: { automationId: { type: "string" } },
			required: ["automationId"],
		},
		run: (c, a) => c.post(`/automations/${encodeURIComponent(a.automationId)}/run`, {}),
	},
	{
		name: "piroam_fleet_list",
		scope: "fleet:read",
		description: "List managed InstaBox Fleet VMs with live cloud state and linked threads.",
		inputSchema: { type: "object", properties: {} },
		run: (c) => c.get("/fleet/boxes"),
	},
	{
		name: "piroam_fleet_manage",
		scope: "fleet:manage",
		description: "Provision, wake, or pause an InstaBox Fleet VM (non-destructive; delete is UI-only).",
		inputSchema: {
			type: "object",
			properties: {
				action: { type: "string", enum: ["create", "wake", "pause"] },
				boxId: { type: "string" },
				payload: { type: "object" },
			},
			required: ["action"],
		},
		run: (c, a) => {
			if (a.action === "create") return c.post("/fleet/boxes", a.payload ?? {});
			return c.post(`/fleet/boxes/${encodeURIComponent(a.boxId)}/${a.action}`, {});
		},
	},
	{
		name: "piroam_guardrails",
		scope: "guardrails:read",
		description: "List guardrail presets or read a thread's guardrail policy.",
		inputSchema: {
			type: "object",
			properties: {
				kind: { type: "string", enum: ["presets", "thread"] },
				threadId: { type: "string" },
			},
			required: ["kind"],
		},
		run: (c, a) =>
			a.kind === "presets"
				? c.get("/guardrails/presets")
				: c.get(`/threads/${encodeURIComponent(a.threadId)}/guardrails`),
	},
	{
		name: "piroam_set_guardrails",
		scope: "guardrails:write",
		description: "Attach, update, or lock a per-thread guardrail policy.",
		inputSchema: {
			type: "object",
			properties: {
				threadId: { type: "string" },
				policy: { type: "object" },
			},
			required: ["threadId", "policy"],
		},
		run: (c, a) => c.put(`/threads/${encodeURIComponent(a.threadId)}/guardrails`, a.policy),
	},
	{
		name: "piroam_checkpoints",
		scope: "checkpoints:read",
		description: "List per-turn git-object workspace checkpoints for a thread.",
		inputSchema: {
			type: "object",
			properties: { threadId: { type: "string" } },
			required: ["threadId"],
		},
		run: (c, a) => c.get(`/threads/${encodeURIComponent(a.threadId)}/checkpoints`),
	},
	{
		name: "piroam_stats",
		scope: "stats:read",
		description: "Get per-thread stats or aggregated spend/usage summary across sessions.",
		inputSchema: {
			type: "object",
			properties: {
				threadId: { type: "string", description: "Omit for aggregated summary" },
				range: { type: "string", enum: ["24h", "7d", "30d", "90d"] },
			},
		},
		run: (c, a) =>
			a.threadId
				? c.get(`/threads/${encodeURIComponent(a.threadId)}/stats`)
				: c.get("/stats/summary", { query: { range: a.range ?? "7d" } }),
	},
];

export function createMcpDispatcher(client) {
	let cachedScopes = null;

	async function loadScopes() {
		if (cachedScopes) return cachedScopes;
		try {
			const caps = await client.get("/capabilities");
			const scopes = caps?.data?.scopes ?? caps?.data?.key?.scopes ?? caps?.scopes ?? caps?.key?.scopes;
			if (Array.isArray(scopes)) {
				cachedScopes = new Set(scopes);
				return cachedScopes;
			}
		} catch {
			// Fall back to advertising all tools; server enforces scope on every call anyway.
		}
		return null;
	}

	return async function handleMessage(msg) {
		if (!msg || typeof msg !== "object") return null;
		const { id, method, params } = msg;
		if (method === "notifications/initialized" || method === "notifications/cancelled") {
			return null;
		}
		if (method === "initialize") {
			return {
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: "2024-11-05",
					capabilities: { tools: {} },
					serverInfo: SERVER_INFO,
				},
			};
		}
		if (method === "ping") {
			return { jsonrpc: "2.0", id, result: {} };
		}
		if (method === "tools/list") {
			const scopes = await loadScopes();
			const tools = MCP_TOOLS.filter((t) => !scopes || scopes.has(t.scope)).map((t) => ({
				name: t.name,
				description: t.description,
				inputSchema: t.inputSchema,
			}));
			return { jsonrpc: "2.0", id, result: { tools } };
		}
		if (method === "tools/call") {
			const name = params?.name;
			const args = params?.arguments ?? {};
			const tool = MCP_TOOLS.find((t) => t.name === name);
			if (!tool) {
				return {
					jsonrpc: "2.0",
					id,
					result: {
						isError: true,
						content: [{ type: "text", text: `Unknown tool: ${String(name)}` }],
					},
				};
			}
			try {
				const out = await tool.run(client, args);
				const text = typeof out === "string" ? out : JSON.stringify(out, null, 2);
				return {
					jsonrpc: "2.0",
					id,
					result: { content: [{ type: "text", text }] },
				};
			} catch (err) {
				const text = err instanceof Error ? err.message : String(err);
				return {
					jsonrpc: "2.0",
					id,
					result: { isError: true, content: [{ type: "text", text }] },
				};
			}
		}
		if (id === undefined) return null;
		return {
			jsonrpc: "2.0",
			id,
			error: { code: -32601, message: `Method not found: ${String(method)}` },
		};
	};
}

// Run stdio server only when executed directly.
const isDirectRun = typeof process.argv[1] === "string" && import.meta.url === `file://${process.argv[1]}`;

if (isDirectRun) {
	const client = new RoamApiClient();
	const dispatch = createMcpDispatcher(client);
	const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
	rl.on("line", async (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		let parsed;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			return;
		}
		const reply = await dispatch(parsed);
		if (reply) {
			process.stdout.write(`${JSON.stringify(reply)}\n`);
		}
	});
}
