// One completed-response read shared by the entire transcript and its composer.
// The live stream belongs to the detailed telemetry view, never to answer footers.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, createElement, useContext, useMemo } from "react";
import { type ResponseRow, SessionStats } from "./contract.ts";
import type { ScopeProps } from "./contract.web.ts";
import { answerTimings } from "./turns.ts";

type Scope = { session: SessionId; rows: readonly ResponseRow[] | undefined; timings: ReadonlyMap<number, string> };
const Responses = createContext<Scope | undefined>(undefined);
const READ = ["responses"] as const;

function useRows(session: SessionId | undefined) {
	const hold = useHeld(SessionStats, session === undefined ? undefined : { session }, READ);
	return hold.kind === "ready" ? hold.held.data.responses.rows : undefined;
}
export function ResponseScope({ session, conversation, children }: ScopeProps) {
	const rows = useRows(session);
	const value = useMemo(
		() => ({ session, rows, timings: answerTimings(rows ?? [], conversation) }),
		[session, conversation, rows],
	);
	return createElement(Responses.Provider, { value }, children);
}
export function useAnswerTiming(dateTime: string | undefined) {
	const scope = useContext(Responses);
	return dateTime === undefined ? undefined : scope?.timings.get(Date.parse(dateTime));
}
export function useRecordedRows(session: SessionId) {
	const scope = useContext(Responses);
	const standalone = useRows(scope?.session === session ? undefined : session);
	return scope?.session === session ? scope.rows : standalone;
}
