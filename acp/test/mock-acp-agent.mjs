#!/usr/bin/env node
// Deterministic mock ACP agent for testing both Google Antigravity (v2) and Mistral Vibe (v1) profiles.
// Supports:
// - `acp --login` (Antigravity headless login stdout prefix + stdin code)
// - `--setup` (Mistral Vibe headless setup URL + device code)
// - `initialize` (v2 for Antigravity, v1 for Vibe)
// - `session/new`, `session/resume`, `session/load`, `session/fork`
// - `session/set_model`, `session/set_mode`, `session/set_config_option`
// - `session/prompt` triggers:
//     ASK_PERMISSION  -> live `session/request_permission`
//     ASK_INTERACTION -> live `session/request_permission` with `interaction_*` question
//     ASK_ELICITATION -> live `elicitation/create` with `q1` + `q1_other`
//     CRASH_NOW       -> writes stderr and exits with code 1 mid-turn
//     HANG_FOR_CANCEL -> waits for `session/cancel`
//     UNKNOWN_RPC     -> sends unknown agent->client request and verifies `-32601`
//     RETRY_AND_OK    -> emits `_session/retrying` then succeeds
//     RATE_LIMIT      -> returns JSON-RPC error `-31001`
//     CHECK_API_KEY   -> reports whether `MISTRAL_API_KEY` env var is set (without leaking value)
//     STREAM_FULL     -> streams thought + tool_call with diff + permission + text + usage_update

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";

let proposalSocket;
let localMcp = false;
const args = process.argv.slice(2);
const profile =
	process.env.MOCK_ACP_PROFILE ||
	(args.includes("--vibe") || process.argv[1]?.includes("vibe") ? "vibe" : "antigravity");

// Headless login simulation (`agy acp --login` or `vibe-acp --setup`).
if (args.includes("--login") || args.includes("--setup")) {
	if (process.env.MOCK_IGNORE_SIGTERM === "1") {
		process.on("SIGTERM", () => {
			// Intentionally ignore SIGTERM to test SIGKILL escalation in stopLogin().
		});
	}
	if (profile === "antigravity") {
		process.stdout.write(
			"Open the following link to authenticate the ACP server: https://accounts.google.example/o/oauth2/auth?mock=1\n",
		);
	} else {
		process.stdout.write("Open https://console.mistral.example/device and enter user code: VIBE-1234\n");
	}
	const rl = createInterface({ input: process.stdin });
	rl.once("line", (code) => {
		if (code.trim().length > 0) {
			process.stdout.write("Authenticated successfully.\n");
			process.exit(0);
		} else {
			process.stderr.write("Empty auth code.\n");
			process.exit(1);
		}
	});
} else {
	runAcpServer();
}

function runAcpServer() {
	const sessions = new Map();
	let sessionCounter = 0;
	let outboundRpcId = 1000;
	const pendingOutbound = new Map();
	const activeCancels = new Map();

	const send = (obj) => {
		process.stdout.write(`${JSON.stringify(obj)}\n`);
	};

	const sendNotification = (method, params) => {
		send({ jsonrpc: "2.0", method, params });
	};

	const sendAgentRequest = (method, params) => {
		const id = outboundRpcId++;
		return new Promise((resolve) => {
			pendingOutbound.set(id, resolve);
			send({ jsonrpc: "2.0", id, method, params });
		});
	};

	const makeSessionPayload = (sid, state) => {
		if (profile === "vibe") {
			return {
				sessionId: sid,
				models: {
					currentModelId: state.model,
					availableModels: [
						{
							modelId: "devstral-2",
							name: "Devstral 2",
							field_meta: { thinking_levels: ["off", "low", "high"] },
						},
						{
							modelId: "mistral-large-3",
							name: "Mistral Large 3",
							field_meta: { thinking_levels: ["off", "low", "high"] },
						},
					],
				},
				modes: {
					currentModeId: state.mode,
					availableModes: [
						{ id: "default", name: "Default" },
						{ id: "plan", name: "Plan" },
					],
				},
				configOptions: [
					{
						id: "thinking",
						name: "Thinking",
						category: "thinking",
						currentValue: state.thoughtLevel,
						options: [
							{ value: "off", name: "Off" },
							{ value: "low", name: "Low" },
							{ value: "high", name: "High" },
						],
					},
				],
			};
		}

		return {
			sessionId: sid,
			models: {
				currentModelId: state.model,
				availableModels: [
					{ modelId: "gemini-3-pro", name: "Gemini 3 Pro" },
					{ modelId: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
				],
			},
			modes: {
				currentModeId: state.mode,
				availableModes: [
					{ id: "default", name: "Default" },
					{ id: "plan", name: "Plan" },
					{ id: "auto", name: "Auto" },
				],
			},
			configOptions: [
				{
					id: "thought_level",
					name: "Thought Level",
					category: "thought_level",
					currentValue: state.thoughtLevel,
					options: [
						{ value: "low", name: "Low" },
						{ value: "medium", name: "Medium" },
						{ value: "high", name: "High" },
					],
				},
			],
		};
	};

	const getOrCreateSession = (sid, resumed) => {
		const id = sid || `mock-${profile}-sess-${++sessionCounter}`;
		let state = sessions.get(id);
		if (!state) {
			state = {
				id,
				model: profile === "vibe" ? "devstral-2" : "gemini-3-pro",
				mode: "default",
				thoughtLevel: profile === "vibe" ? "low" : "medium",
				resumed: Boolean(resumed),
				turnCount: 0,
			};
			sessions.set(id, state);
		} else if (resumed) {
			state.resumed = true;
		}
		return state;
	};

	const rl = createInterface({ input: process.stdin });
	rl.on("line", (line) => {
		if (!line.trim()) return;
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			return;
		}

		// Response to our agent->client request.
		if (msg.id !== undefined && msg.method === undefined) {
			const resolver = pendingOutbound.get(msg.id);
			if (resolver) {
				pendingOutbound.delete(msg.id);
				resolver(msg);
			}
			return;
		}

		if (msg.method === "session/cancel") {
			const sid = msg.params?.sessionId;
			const cancelFn = activeCancels.get(sid);
			if (cancelFn) cancelFn();
			return;
		}

		if (msg.id === undefined) return;
		void handleRequest(msg.id, msg.method, msg.params || {});
	});

	async function handleRequest(id, method, params) {
		if (method === "initialize") {
			const forcedVersion = process.env.MOCK_ACP_PROTOCOL_VERSION
				? Number(process.env.MOCK_ACP_PROTOCOL_VERSION)
				: 1;
			if (profile === "vibe") {
				send({
					jsonrpc: "2.0",
					id,
					result: {
						protocolVersion: forcedVersion,
						agentInfo: { name: "@mistralai/mistral-vibe", title: "Mistral Vibe", version: "3.2.7-mock" },
						agentCapabilities: {
							loadSession: true,
							sessionCapabilities: { resume: {}, fork: {}, close: {}, list: {} },
						},
						authMethods: [{ id: "browser-auth", name: "Mistral AI Studio" }],
					},
				});
			} else {
				send({
					jsonrpc: "2.0",
					id,
					result: {
						protocolVersion: forcedVersion,
						agentInfo: { name: "Antigravity ACP Server", version: "1.6.1-mock" },
						agentCapabilities: {
							loadSession: true,
							sessionCapabilities: { resume: {}, load: {}, fork: {}, close: {} },
						},
						authMethods: [{ id: "oauth-personal", name: "Continue with Google" }],
					},
				});
			}
			return;
		}

		if (["session/new", "session/resume", "session/load"].includes(method)) {
			// Simulate agy resolving the provider identity before creating/resuming a turn.
			if (
				profile === "antigravity" &&
				process.env.GEMINI_HOME &&
				existsSync(`${process.env.GEMINI_HOME}/enforce-fixture-login`)
			) {
				const flag = args.indexOf("--gemini-dir");
				const dir = flag < 0 ? `${process.env.HOME}/.gemini` : args[flag + 1];
				if (!existsSync(`${dir}/antigravity-cli/fixture-login`)) {
					send({ jsonrpc: "2.0", id, error: { code: -32000, message: "Authentication required" } });
					return;
				}
			}
			localMcp = params.mcpServers?.some((s) => s.name === "executor" && s.args.includes("mcp"));
			const tool = params.mcpServers?.find((s) => s.name === "roam-delegate");
			proposalSocket = tool?.env.find((e) => e.name === "ROAM_ACP_PROPOSAL_SOCKET")?.value;
		}
		if (method === "session/new") {
			const st = getOrCreateSession("", false);
			send({ jsonrpc: "2.0", id, result: makeSessionPayload(st.id, st) });
			return;
		}

		if (method === "session/resume" || method === "session/load") {
			const st = getOrCreateSession(params.sessionId || "", true);
			st.resumedVia = method;
			send({ jsonrpc: "2.0", id, result: makeSessionPayload(st.id, st) });
			return;
		}

		if (method === "session/fork") {
			const forked = getOrCreateSession("", false);
			send({ jsonrpc: "2.0", id, result: makeSessionPayload(forked.id, forked) });
			return;
		}

		if (method === "session/set_model") {
			const st = getOrCreateSession(params.sessionId, false);
			st.model = params.modelId || st.model;
			send({ jsonrpc: "2.0", id, result: {} });
			return;
		}

		if (method === "session/set_mode") {
			const st = getOrCreateSession(params.sessionId, false);
			st.mode = params.modeId || st.mode;
			sendNotification("session/update", {
				sessionId: st.id,
				update: { sessionUpdate: "current_mode_update", currentModeId: st.mode },
			});
			send({ jsonrpc: "2.0", id, result: {} });
			return;
		}

		if (method === "session/set_config_option") {
			const st = getOrCreateSession(params.sessionId, false);
			if (params.configId === "thought_level" || params.configId === "thinking") {
				st.thoughtLevel = params.value || st.thoughtLevel;
			}
			const payload = makeSessionPayload(st.id, st);
			sendNotification("session/update", {
				sessionId: st.id,
				update: { sessionUpdate: "config_option_update", configOptions: payload.configOptions },
			});
			send({ jsonrpc: "2.0", id, result: { configOptions: payload.configOptions } });
			return;
		}

		if (method === "session/prompt") {
			const sid = params.sessionId;
			const st = getOrCreateSession(sid, false);
			st.turnCount += 1;
			const text = Array.isArray(params.prompt) ? params.prompt.map((p) => p.text || "").join("\n") : "";

			if (text.includes("RATE_LIMIT")) {
				send({
					jsonrpc: "2.0",
					id,
					error: { code: -31001, message: "Rate limit exceeded; retry after 5s" },
				});
				return;
			}

			if (text.includes("CRASH_WITH_SECRET")) {
				process.stderr.write(
					'fatal auth failure Authorization: Bearer eyJhbGciOi.superSecretToken999 sk-live-secret123456789 AIzaSyDummySecretKey1234567890 ibk_secret999888777 https://accounts.google.example/oauth?code=SECRET_OAUTH_CODE&token=TOK999 {"api_key":"json-secret-val"}\n',
				);
				process.exit(1);
			}

			if (text.includes("CRASH_NOW")) {
				process.stderr.write("mock-acp-agent: simulated fatal crash mid-turn\n");
				process.exit(1);
			}

			if (text.includes("OVERSIZED_LINE")) {
				sendNotification("session/update", {
					sessionId: sid,
					update: {
						sessionUpdate: "agent_message_chunk",
						content: { type: "text", text: "X".repeat(32_768) },
					},
				});
				send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
				return;
			}

			if (text.includes("RETRY_AND_OK")) {
				sendNotification("_session/retrying", {
					sessionId: sid,
					attempt: 1,
					maxAttempts: 3,
					reason: "Upstream 503 temporary overload",
				});
			}

			// Emit thinking chunk.
			sendNotification("session/update", {
				sessionId: sid,
				update: {
					sessionUpdate: "agent_thought_chunk",
					content: {
						type: "text",
						text: `Planning with ${st.model} (thought=${st.thoughtLevel}, mode=${st.mode})...`,
					},
				},
			});

			// Emit tool call + diff update.
			sendNotification("session/update", {
				sessionId: sid,
				update: {
					sessionUpdate: "tool_call",
					toolCallId: `tool-${st.turnCount}`,
					title: "Edit hello.ts",
					kind: "edit",
					status: "in_progress",
					rawInput: { path: "hello.ts" },
				},
			});
			sendNotification("session/update", {
				sessionId: sid,
				update: {
					sessionUpdate: "tool_call_update",
					toolCallId: `tool-${st.turnCount}`,
					title: "Edit hello.ts",
					kind: "edit",
					status: "completed",
					content: [
						{
							type: "diff",
							path: "hello.ts",
							oldText: 'export const greeting = "old";',
							newText: 'export const greeting = "hello from ACP";',
						},
					],
				},
			});

			let extraNote = "";
			const localSend = text.match(/\n\nTEST_ROAM ([a-f0-9-]{36})$/);
			if (localSend && proposalSocket)
				extraNote = await new Promise((resolve) =>
					execFile(
						"roam",
						["threads", "send", localSend[1], "--prompt", "approved through fixture"],
						{ timeout: 12000 },
						(error, stdout) => resolve(error ? "local denied" : stdout),
					),
				);
			if (text === "TEST_MCP") extraNote = localMcp ? " mcp=present" : " mcp=absent";
			if (text === "TEST_LOCAL")
				extraNote =
					existsSync(`${process.env.HOME}/fixture-auth`) &&
					process.env.HOME !== (profile === "vibe" ? process.env.VIBE_HOME : process.env.GEMINI_HOME)
						? " fixture=host"
						: " fixture=isolated";
			if (text === "CHECK_GH_TURN") extraNote = process.env.GH_TOKEN ? " GH=present" : " GH=absent";
			if (text === "CHECK_GH_ECHO" && process.env.GH_TOKEN === `github_pat_${"x".repeat(40)}`)
				extraNote = process.env.GH_TOKEN;
			const request = text.match(
				/^Delegation is enabled for this turn\.[^\n]*roam_delegate[^\n]*\n\n(MOCK_DELEGATE .*)$/,
			)?.[1];
			if (request && proposalSocket) {
				const answer = await new Promise((resolve, reject) => {
					const conn = createConnection(proposalSocket);
					conn.setTimeout(15000, () => conn.destroy(new Error("Timed out")));
					conn.on("error", reject);
					let data = "";
					conn.on("connect", () =>
						conn.write(
							`${JSON.stringify({
								arguments: {
									action: request.split(" ")[2] || "launch",
									child: request.split(" ")[1],
									preset: request.split(" ")[1],
									name: "Reviewed child",
									text: "child prompt",
								},
							})}\n`,
						),
					);
					conn.on("data", (chunk) => {
						data += chunk;
					});
					conn.on("end", () => resolve(JSON.parse(data).text));
				});
				extraNote += ` DELEGATE=${answer}`;
			}

			if (text.includes("UNKNOWN_RPC")) {
				const resp = await sendAgentRequest("custom/nonexistent_method", { sessionId: sid });
				extraNote += ` UNKNOWN_RPC_CODE=${resp.error?.code ?? "none"}`;
			}

			if (text.includes("CONCURRENT_PERMISSIONS")) {
				const [p1, p2] = await Promise.all([
					sendAgentRequest("session/request_permission", {
						sessionId: sid,
						toolCall: { toolCallId: "conc-1", title: "Concurrent Action 1", kind: "execute" },
						options: [{ optionId: "allow_1", name: "Allow 1", kind: "allow_once" }],
					}),
					sendAgentRequest("session/request_permission", {
						sessionId: sid,
						toolCall: { toolCallId: "conc-2", title: "Concurrent Action 2", kind: "execute" },
						options: [{ optionId: "allow_2", name: "Allow 2", kind: "allow_once" }],
					}),
				]);
				extraNote += ` PERM1=${p1.result?.outcome?.optionId ?? "cancelled"} PERM2=${p2.result?.outcome?.optionId ?? "cancelled"}`;
			}

			if (text.includes("ASK_PERMISSION") || text.includes("STREAM_FULL")) {
				const permResp = await sendAgentRequest("session/request_permission", {
					sessionId: sid,
					toolCall: {
						toolCallId: `perm-call-${st.turnCount}`,
						title: "Run git status",
						kind: "execute",
						rawInput: { command: "git status" },
					},
					options: [
						{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
						{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
					],
				});
				const outcome = permResp.result?.outcome;
				extraNote += ` PERM=${outcome?.outcome}:${outcome?.optionId ?? ""}`;
			}

			if (text.includes("ASK_INTERACTION")) {
				const interResp = await sendAgentRequest("session/request_permission", {
					sessionId: sid,
					toolCall: {
						toolCallId: `interaction_q_${st.turnCount}`,
						title: "Which test runner should I use?",
						kind: "interaction_question",
					},
					options: [
						{ optionId: "interaction_node", name: "node:test", kind: "allow_once" },
						{ optionId: "interaction_vitest", name: "vitest", kind: "allow_once" },
					],
				});
				const outcome = interResp.result?.outcome;
				extraNote += ` INTERACTION=${outcome?.optionId ?? "cancelled"}:${outcome?.answer ?? ""}`;
			}

			if (text.includes("ASK_ELICITATION")) {
				const elicitResp = await sendAgentRequest("elicitation/create", {
					sessionId: sid,
					message: "Confirm deployment target",
					requestedSchema: {
						type: "object",
						required: ["q1"],
						properties: {
							q1: { type: "string", title: "Target environment", enum: ["staging", "prod", "other"] },
							q1_other: { type: "string", title: "Custom environment" },
						},
					},
				});
				extraNote += ` ELICIT=${elicitResp.result?.action}:${JSON.stringify(elicitResp.result?.content ?? {})}`;
			}

			if (text.includes("HANG_FOR_CANCEL")) {
				let cancelled = false;
				const waitCancel = new Promise((resolve) => {
					activeCancels.set(sid, () => {
						cancelled = true;
						resolve();
					});
				});
				const permPromise = sendAgentRequest("session/request_permission", {
					sessionId: sid,
					toolCall: { toolCallId: "hang-1", title: "Long running approval", kind: "execute" },
					options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
				});
				await Promise.race([waitCancel, permPromise]);
				activeCancels.delete(sid);
				send({ jsonrpc: "2.0", id, result: { stopReason: cancelled ? "cancelled" : "end_turn" } });
				return;
			}

			if (text.includes("CHECK_API_KEY")) {
				const present = Boolean(process.env.MISTRAL_API_KEY && process.env.MISTRAL_API_KEY.length > 0);
				extraNote += ` API_KEY_PRESENT=${present}`;
			}

			if (st.resumedVia) {
				extraNote += ` RESUMED_VIA=${st.resumedVia}`;
			}

			const reply =
				text.startsWith("Swarm planning ") && text.includes("PLAN_VM")
					? JSON.stringify({
							nonce: text.split("\n")[0].split(" ")[2],
							jobs: [
								{ lens: "implement", complex: true },
								{ lens: "regression", complex: false },
							],
						})
					: text.startsWith("Swarm planning ") && text.includes("PLAN_TWO")
						? JSON.stringify({
								nonce: text.split("\n")[0].split(" ")[2],
								jobs: [
									{ lens: "design", complex: false },
									{ lens: "review", complex: false },
								],
							})
						: `[${profile}] model=${st.model} thought=${st.thoughtLevel} mode=${st.mode} echo=${text}${extraNote}`;
			const mid = Math.ceil(reply.length / 2);
			sendNotification("session/update", {
				sessionId: sid,
				update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply.slice(0, mid) } },
			});
			sendNotification("session/update", {
				sessionId: sid,
				update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply.slice(mid) } },
			});

			sendNotification("session/update", {
				sessionId: sid,
				update: {
					sessionUpdate: "usage_update",
					used: 1850,
					size: 128000,
					cost: { amount: 0.0042, currency: "USD" },
					_meta: {
						inputTokens: 1200,
						outputTokens: 650,
						cachedTokens: 300,
						tokensPerSecond: 64.5,
						lastTurnDuration: 1.4,
					},
				},
			});

			send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
			return;
		}

		send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method: ${method}` } });
	}
}
