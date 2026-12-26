import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	callerKeyOf,
	forbidden,
	type PiRoamPrincipal,
	ShareList,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { defaultBinaryForHarness } from "./acp/harness.ts";
import { type AcpSessionId, AcpSessionKind } from "./contract.ts";
import type { StoredProviderRecord } from "./store.ts";

const deny = () =>
	forbidden("Local tools require the signed-in Pi owner, their own provider and a private ACP thread. Check sharing.");

/** Resolve only a standard local installation, never an arbitrary override or a project PATH entry. */
export function localExecutable(
	provider: Pick<StoredProviderRecord, "harness" | "binaryPath" | "profileDir" | "canonicalProfileDir">,
) {
	const name = defaultBinaryForHarness(provider.harness);
	const refused = () =>
		forbidden("Local tools require a standard installation of agy or vibe-acp and a private provider profile.");
	if (!name || !process.getuid) throw refused();
	const uid = process.getuid();
	const profile = statSync(provider.profileDir);
	if (
		!profile.isDirectory() ||
		profile.uid !== uid ||
		(profile.mode & 0o077) !== 0 ||
		realpathSync(provider.profileDir) !== provider.canonicalProfileDir
	)
		throw refused();
	const roots = [path.join(homedir(), ".local/bin"), "/usr/local/bin", "/usr/bin"];
	for (const root of roots) {
		const bin = path.join(root, name);
		if (provider.binaryPath !== name && provider.binaryPath !== bin) continue;
		try {
			const resolved = realpathSync(bin);
			const stat = statSync(resolved);
			if (resolved !== bin && !resolved.startsWith(`${homedir()}/.local/`) && !resolved.startsWith("/usr/"))
				throw refused();
			// uv may install the owner-only Vibe shim with 0775. A single-link file
			// below an owner-only HOME cannot be reached through that path by its group.
			const home = statSync(homedir());
			const sealed =
				resolved.startsWith(`${homedir()}/.local/`) &&
				home.uid === uid &&
				!(home.mode & 0o077) &&
				stat.nlink === 1 &&
				stat.uid === uid;
			if (
				!stat.isFile() ||
				!(stat.mode & 0o111) ||
				stat.mode & (sealed ? 0o6002 : 0o6022) ||
				![0, uid].includes(stat.uid)
			)
				throw refused();
			return {
				bin,
				identity: JSON.stringify([resolved, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]),
			};
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw refused();
		}
	}
	throw refused();
}

/** A person opening the ACP thread, not a REST principal or a worker acting for the owner. */
export async function requirePrivateLocal(
	ctx: Ctx<PiRoamPrincipal>,
	caller: Caller,
	workspace: WorkspaceId,
	thing: AcpSessionId,
	provider: StoredProviderRecord,
	revoke?: () => void,
) {
	const person = ctx.principal;
	if (
		person?.kind !== "person" ||
		!person.signIn ||
		caller.kind !== "person" ||
		caller.person !== person.person ||
		person.person !== provider.ownerPerson
	)
		throw deny();
	const callerKey = callerKeyOf(caller);
	const things = await ctx.get(Things, {});
	const owner = await ctx.get(OwnerAccess, { callerKey });
	const answer = await things.answerOf({ workspace, thing, callerKey }, ctx);
	if (
		!owner.owner.value ||
		(await things.owner({}, ctx)) !== person.person ||
		answer?.kind !== AcpSessionKind.name ||
		!answer.ticks.includes("operate")
	)
		throw deny();
	const shares = await ctx.get(ShareList, { workspace, thing });
	const watch = await shares.list.watch(ctx);
	const rows = watch.value.rows;
	const sole = rows[0];
	if (rows.length !== 1 || !sole?.owner || sole.party.kind !== "person" || sole.party.person !== person.person) {
		await watch.stop();
		throw deny();
	}
	if (!revoke) {
		await watch.stop();
		return;
	}
	const current = await owner.owner.watch(ctx);
	let closed = false;
	const stop = () => {
		if (!closed) revoke();
	};
	// Any access change requires a new approval. No fallback on failure or loss of the client.
	watch.start(async (update) => {
		if (update.kind === "failed" || update.retired || JSON.stringify(update.value.rows) !== JSON.stringify(rows))
			stop();
	});
	current.start(async (update) => {
		if (update.kind === "failed" || update.retired || !update.value) stop();
	});
	void watch.closed.then(stop, stop);
	void current.closed.then(stop, stop);
	if (!current.value) stop();
	return async () => {
		closed = true;
		await Promise.all([watch.stop(), current.stop()]);
	};
}

// A remembered grant is authorization metadata, never a credential or a client-supplied
// environment. Keep watching effective access even with no composer open between turns.
export type LocalGrant = {
	id: string;
	person: string;
	binding: string;
	names: string[];
	machineFile: boolean;
	abort: AbortController;
};
export async function monitorGrant(
	host: import("@earendil-works/pi-roam/v1").Host<PiRoamPrincipal>,
	workspace: WorkspaceId,
	thing: AcpSessionId,
	grant: LocalGrant,
	retain: (ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
	drop: () => void,
) {
	const ready = Promise.withResolvers<void>();
	const signal = grant.abort.signal;
	const ended = () => {
		ready.reject(deny());
		drop();
	};
	void host
		.root(
			async (ctx) => {
				await retain(ctx);
				const shares = await ctx.get(ShareList, { workspace, thing });
				const watch = await shares.list.watch(ctx);
				const rows = watch.value.rows;
				const sole = rows[0];
				if (
					rows.length !== 1 ||
					!sole?.owner ||
					sole.party.kind !== "person" ||
					sole.party.person !== grant.person ||
					signal.aborted
				)
					throw deny();
				watch.start(async (event) => {
					if (
						event.kind === "failed" ||
						event.retired ||
						JSON.stringify(event.value.rows) !== JSON.stringify(rows)
					)
						drop();
				});
				ready.resolve();
				await watch.closed;
			},
			withAbortSignal(signal, BACKGROUND_CONTEXT),
		)
		.then(ended, ended);
	await ready.promise;
}
