// Unified Bifrost Manager data types and filter helpers (works across local host Bifrost and remote gateway URLs).

export type Prices = {
	readonly input: number | null;
	readonly output: number | null;
	readonly read: number | null;
	readonly write: number | null;
};

export type Loaded = {
	readonly name: string | null;
	readonly context: number | null;
	readonly output: number | null;
	readonly vision: boolean;
	readonly reasoning: boolean;
	readonly efforts: readonly string[];
	readonly cost: Prices;
};

export type Row = {
	readonly id: string;
	readonly provider: string;
	readonly name: string;
	readonly mode: string;
	readonly source: "local" | "gateway" | "both";
	readonly gatewayUrl: string | null;
	readonly context: number | null;
	readonly output: number | null;
	readonly cost: Prices;
	readonly reasoning: boolean;
	readonly vision: boolean;
	readonly tools: boolean;
	readonly efforts: readonly string[];
	readonly inputs: readonly string[];
	readonly outputs: readonly string[];
	readonly degraded: boolean | null;
	readonly visible: boolean | null;
	readonly pi: Loaded | null;
	readonly cli: boolean | null;
	readonly issues: string[];
};

export type GatewaySummary = {
	readonly thing: string;
	readonly baseUrl: string;
	readonly isLocal: boolean;
	readonly status: string;
	readonly modelCount: number;
	readonly skippedCount: number;
	readonly refreshedAt: number | null;
	readonly lastCheckedAt: number | null;
	readonly lastError: string | null;
};

export type LocalHostStatus = {
	readonly api: boolean;
	readonly gateway: boolean;
	readonly version: string;
	readonly release: string;
	readonly models: number | null;
	readonly directCount: number | null;
	readonly gatewayCount: number | null;
	readonly sync: string;
	readonly timer: boolean | null;
	readonly lastSync: string;
	readonly history: readonly string[];
	readonly publicNames: number | null;
	readonly verifiedAt: number | null;
	readonly backup: boolean;
	readonly quality?: {
		readonly count: number;
		readonly total: number;
		readonly blocked: boolean;
		readonly checkedAt: number;
	};
};

export type UsageWindow = {
	readonly id: string;
	readonly kind: "session" | "weekly" | "monthly" | "other";
	readonly label: string;
	readonly usedPercent: number;
	readonly resetsAt?: string;
	readonly detail?: string;
};

export type ProviderBalance = {
	readonly amount: number;
	readonly currency: string;
	readonly total?: number;
	readonly used?: number;
	readonly pending?: number;
	readonly reserved?: number;
	readonly unitAmount?: number;
	readonly unitLabel?: string;
};

export type SpendWindow = {
	readonly requests: number;
	readonly totalTokens: number;
	readonly cachedReadTokens: number;
	readonly costUsd: number;
};

export type ProviderUsageRow = {
	readonly id: string;
	readonly name: string;
	readonly upstreamSupported: boolean;
	readonly status: string;
	readonly plan?: string | null;
	readonly windows: readonly UsageWindow[];
	readonly balance?: ProviderBalance | null;
	readonly checkedAt: string;
	readonly stale: boolean;
	readonly warning?: string;
	readonly error?: string;
	readonly lastError?: string;
	readonly meta?: Record<string, unknown>;
	readonly gatewaySpend?: {
		readonly "24h"?: SpendWindow | null;
		readonly "7d"?: SpendWindow | null;
		readonly "30d"?: SpendWindow | null;
	};
};

export type GatewayUsagePayload = {
	readonly ok: boolean;
	readonly version: number;
	readonly checkedAt: string;
	readonly stale?: boolean;
	readonly virtualKey?: {
		readonly id?: string | null;
		readonly name?: string | null;
		readonly authorizedProviderCount: number;
	};
	readonly gatewayTotals?: {
		readonly "24h"?: SpendWindow;
		readonly "7d"?: SpendWindow;
		readonly "30d"?: SpendWindow;
	};
	readonly providers: readonly ProviderUsageRow[];
};

export type BifrostUsageSourceEntry = {
	readonly id: string;
	readonly label: string;
	readonly baseUrl: string;
	readonly data: GatewayUsagePayload | null;
	readonly error: string | null;
};

export type BifrostUsageSnapshot = {
	readonly time: number;
	readonly sources: readonly BifrostUsageSourceEntry[];
};

export type BifrostSnapshot = {
	readonly time: number;
	readonly mode: "local" | "remote" | "hybrid" | "unconfigured";
	readonly gateways: readonly GatewaySummary[];
	readonly local: LocalHostStatus | null;
	readonly warnings: readonly string[];
	readonly rows: readonly Row[];
};

export const missing = (r: Row): boolean => r.cost.input === null || r.cost.output === null;
export const zero = (r: Row): boolean => r.cost.input === 0 && r.cost.output === 0;

export function isLocalUrl(raw: string): boolean {
	try {
		const host = new URL(raw).hostname.toLowerCase();
		return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
	} catch {
		return false;
	}
}

export function match(row: Row, filter: string): boolean {
	switch (filter) {
		case "Sync issues":
			return row.issues.some((s) => s.startsWith("Sync: "));
		case "Needs review":
			return row.issues.length > 0;
		case "Chat":
			return row.mode === "chat";
		case "In Pi":
			return row.pi !== null;
		case "Outside Pi":
			return row.pi === null;
		case "Vision":
			return row.vision;
		case "Reasoning":
			return row.reasoning;
		case "Tools":
			return row.tools;
		case "1M+ context":
			return (row.context ?? 0) >= 1_000_000;
		case "Zero rates":
			return zero(row);
		case "Missing price":
			return missing(row);
		case "Degraded":
			return row.degraded === true;
		case "Unknown mode":
			return row.mode === "unknown";
		case "Catalog conflict":
			return row.issues.some((s) => s.startsWith("Catalog differs"));
		case "Drift":
			return row.issues.some((s) => s.startsWith("Drift"));
		default:
			return true;
	}
}
