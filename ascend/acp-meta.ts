import type { AcpHarness, AcpSessionStatus } from "../acp/contract.ts";

export type SessionMeta = {
	readonly harness: AcpHarness;
	readonly model: string;
	readonly folder: string;
	readonly status: AcpSessionStatus;
	readonly updatedAt: number;
};

/** Streamed chunks advance updatedAt. The rail displays minutes, while the transcript keeps exact time. */
export function sameSessionMeta(prev: SessionMeta | undefined, next: SessionMeta | undefined): boolean {
	if (!prev || !next) return prev === next;
	if (
		prev.status !== next.status ||
		prev.model !== next.model ||
		prev.harness !== next.harness ||
		prev.folder !== next.folder
	)
		return false;
	return (
		prev.updatedAt === next.updatedAt ||
		(next.status === "running" && Math.floor(prev.updatedAt / 60_000) === Math.floor(next.updatedAt / 60_000))
	);
}
