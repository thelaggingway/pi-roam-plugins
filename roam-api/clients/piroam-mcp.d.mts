import type { RoamApiClient } from "./http-client.mjs";

export type McpReply = {
	jsonrpc: "2.0";
	id: unknown;
	result?: Record<string, unknown>;
	error?: { code: number; message: string };
};

export declare function createMcpDispatcher(
	client: RoamApiClient,
): (msg: {
	jsonrpc?: string;
	id?: unknown;
	method?: string;
	params?: Record<string, unknown>;
}) => Promise<McpReply | null>;
