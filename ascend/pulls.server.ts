import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
	allow,
	arr,
	constant,
	deny,
	eq,
	type FacetHost,
	forbidden,
	inArray,
	int,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import type { SessionRemovedStep } from "@earendil-works/pi-roam/v1/server/sessions";
import { ascendPlugin } from "./plugin.ts";
import { dueAt, MAX_PULLS, pullOf } from "./pulls.ts";
import { Pull, PullFields, PullList, PullRecorder, RecordLinks } from "./pulls-contract.ts";

const Links = ascendPlugin.table("pulls", {
	version: 1,
	columns: { ...PullFields, url: str() },
	key: ["session", "url"],
});
const Store = ascendPlugin.local("pulls-store", {
	version: 1,
	params: {},
	members: {
		revision: int(),
		record: method(obj({ session: SessionId, links: RecordLinks })),
		list: method(obj({ sessions: arr(SessionId) }), arr(Pull)),
		refresh: method(obj({ session: SessionId, url: str() })),
		forget: method(obj({ session: SessionId })),
	},
});

const execute = promisify(execFile);
const run = async (args: string[]) =>
	(
		await execute("gh", args, {
			timeout: 8000,
			maxBuffer: 64 * 1024,
			windowsHide: true,
			env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_HOST: "github.com" },
		})
	).stdout;

// This is exclusively a local read. No machine contract, shell, checkout or session worker is involved.
export async function readPull(url: string, gh = run) {
	if (!pullOf(url)) return;
	try {
		await gh(["auth", "status", "--hostname", "github.com"]);
		const { state, isDraft, title } = JSON.parse(await gh(["pr", "view", url, "--json", "state,isDraft,title"]));
		if (!["OPEN", "MERGED", "CLOSED"].includes(state) || typeof title !== "string" || typeof isDraft !== "boolean")
			return;
		return { state: state as string, isDraft, title: title.slice(0, 300) };
	} catch {
		return undefined;
	} // Missing gh, expired login, inaccessible repository or offline.
}

export function servePulls(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_params, self) => {
		const links = self.table(Links);
		const revision = self.writable(0);
		const changed = () => revision.set(revision.value + 1);
		const pending = new Map<string, ReturnType<typeof readPull>>();
		return {
			revision: self.derive([revision], ([r]) => r),
			record: async ({ session, links: input }, ctx) => {
				const parsed = input.urls.map((url) => {
					const pull = pullOf(url);
					if (!pull) throw invalid("args", "Invalid GitHub pull URL");
					return pull;
				});
				const moved = await self.tx(async (tx) => {
					const rows = new Map<string, Pull>();
					for await (const row of tx.rows(
						links,
						query(Links).where((r) => eq(r.session, session)),
					))
						rows.set(row.url, row);
					// gh often prints nothing after a merge/edit. Recheck existing links, never infer a repository.
					if (input.changed && !parsed.length)
						for (const row of rows.values()) {
							if (input.number === undefined || row.number === input.number) parsed.push(row);
						}
					let at = Math.max(Date.now(), ...Array.from(rows.values(), (r) => r.linkedAt + 1));
					let dirty = false;
					for (const pull of parsed) {
						const old = rows.get(pull.url);
						if (old && (!input.changed || old.state === "MERGED")) continue;
						const row = {
							...(old ?? { session, ...pull, state: "", title: "", isDraft: false, syncedAt: 0 }),
							linkedAt: at++,
							checkedAt: 0,
						};
						rows.set(row.url, row);
						tx.put(links, row);
						dirty = true;
					}
					for (const row of [...rows.values()].sort((a, b) => b.linkedAt - a.linkedAt).slice(MAX_PULLS))
						tx.delete(links, { session, url: row.url });
					return dirty;
				}, ctx);
				if (moved) changed();
				return null;
			},
			list: ({ sessions }, ctx) =>
				self.tx(async (tx) => {
					const rows: Pull[] = [];
					if (sessions.length)
						for await (const row of tx.rows(
							links,
							query(Links).where((r) => inArray(r.session, sessions)),
						))
							rows.push(row);
					return rows.sort((a, b) => b.linkedAt - a.linkedAt);
				}, ctx),
			refresh: async (key, ctx) => {
				const row = await self.tx((tx) => tx.get(links, key), ctx);
				if (!row || dueAt(row) > Date.now()) return null;
				let task = pending.get(row.url);
				if (!task) {
					if (pending.size >= 3) return null;
					task = readPull(row.url);
					pending.set(row.url, task);
					void task.finally(() => pending.delete(row.url));
				}
				const result = await task;
				const checkedAt = Date.now();
				await self.tx(async (tx) => {
					const current = await tx.get(links, key);
					// A new command, a concurrent refresh or permanent removal supersedes this read.
					if (current?.linkedAt === row.linkedAt && current.checkedAt === row.checkedAt)
						tx.put(links, { ...current, checkedAt, ...(result ? { ...result, syncedAt: checkedAt } : {}) });
				}, ctx);
				changed();
				return null;
			},
			forget: async ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(links, (r) => eq(r.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		PullRecorder,
		(_params, _principal, { session }, self) => {
			const store = self.get(Store, {});
			return { record: (links, ctx) => store.record({ session, links }, ctx) };
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : deny("worker only")),
		},
	);

	host.serve(
		PullList,
		(_params, principal, { owner }, self) => {
			const store = self.get(Store, {});
			const runtime = self.registry(ServerRuntime);
			const reader = callerKey(principal);
			return {
				// The local gh identity belongs to the host. Other session readers get only links in their transcript.
				revision: owner ? store.revision : constant(-1),
				list: async (args, ctx) => {
					const rows = await store.list(args, ctx);
					if (!rows.length) return { rows: [] };
					return runtime.value.host.root(async (root) => {
						const allowed = new Set<SessionId>();
						for (const session of new Set(rows.map((r) => r.session))) {
							const access = await root.get(SessionAccess, { session, callerKey: reader });
							if (access.answer.value?.ticks.includes("read")) allowed.add(session);
							access.release();
						}
						return {
							rows: rows
								.filter((r) => allowed.has(r.session))
								.map((r) =>
									owner ? r : { ...r, title: "", state: "", isDraft: false, syncedAt: 0, checkedAt: 0 },
								),
						};
					}, ctx);
				},
				refresh: async (key, ctx) => {
					if (!owner || !pullOf(key.url)) throw forbidden("Pull refresh unavailable");
					const allowed = await runtime.value.host.root(async (root) => {
						const access = await root.get(SessionAccess, { session: key.session, callerKey: reader });
						try {
							return access.answer.value?.ticks.includes("read") === true;
						} finally {
							access.release();
						}
					}, ctx);
					if (!allowed) throw forbidden("Pull refresh unavailable");
					return store.refresh(key, ctx);
				},
			};
		},
		{
			admit: (_params, principal, self) => {
				if (principal.kind !== "person") return constant(deny("person only"));
				const access = self.get(OwnerAccess, { callerKey: callerKey(principal) });
				return self.derive([access.owner], ([owner]) => allow({ owner: owner === true }));
			},
		},
	);
}
export const forgetPulls: SessionRemovedStep = async (session, ctx) => {
	await (await ctx.get(Store, {})).forget({ session }, ctx);
};
