// The instabox account on the server: the owner's object over the CLI's sign-in on this device.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { Account, ownMachine } from "./account.server.ts";
import { Cli } from "./cli.server.ts";
import { CliLogin } from "./cli-login.server.ts";
import { type CliRun, type Connection, Instabox, type Login } from "./contract.ts";

export default defineFacet((host) => {
	// The plugin's, not an object's: what was run goes on while no page shows it.
	const tool = new Cli(process.env, () => ownMachine(process.env));
	host.serve(
		Instabox,
		(_params, _principal, _admitted, self) => {
			const account = new Account(process.env);
			const connection = self.writable<Connection>({ source: "demo", api: account.api });
			const revision = self.writable(0);
			const login = self.writable<Login>({ state: "idle" });
			const changed = async () => {
				connection.set({ source: await account.source(), api: account.api });
				revision.set(revision.value + 1);
			};
			const runs = self.writable<CliRun[]>([]);
			const cli = new CliLogin(process.env, (now) => login.set(now), changed);
			self.onLive(async (ctx) => {
				tool.watch((now) => runs.set([...now]), ctx.abortSignal);
				await changed();
			});
			return {
				connection: self.derive([connection], ([now]) => now),
				revision: self.derive([revision], ([now]) => now),
				login: self.derive([login], ([now]) => now),
				runs: self.derive([runs], ([now]) => now),
				commands: async () => {
					const { version, commands } = await tool.catalogue();
					return { version, commands: [...commands] };
				},
				run: async ({ argv, input }) => ({ run: await tool.run(argv, input) }),
				stopRun: async ({ run }) => {
					tool.stop(run);
					return null;
				},
				signIn: async ({ provider }) => {
					cli.start(provider);
					return null;
				},
				cancelSignIn: async () => {
					cli.stop();
					return null;
				},
				signOut: async () => {
					await cli.logout();
					await changed();
					return null;
				},
				read: async ({ name, params, query }, ctx) => ({ answer: await account.read(name, params, query, ctx) }),
				change: async ({ name, params, body, confirm }, ctx) => ({
					answer: await account.change(name, params, body, confirm, ctx),
				}),
				who: async (_args, ctx) => {
					// The CLI may have signed in or out in a terminal since: the app asks this each time it opens.
					if ((await account.source()) !== connection.value.source) await changed();
					return account.who(ctx);
				},
				fleet: ({ org }, ctx) => account.fleet(org, ctx),
				metrics: ({ machine, hours }, ctx) => account.metrics(machine, hours, ctx),
				logs: ({ machine }, ctx) => account.logs(machine, ctx),
				files: ({ machine, path }, ctx) => account.files(machine, path, ctx),
				snapshots: ({ org }, ctx) => account.snapshots(org, ctx),
				usage: ({ org }, ctx) => account.usage(org, ctx),
				act: async ({ machine, action, confirm }, ctx) => {
					await account.act(machine, action, confirm, ctx);
					return null;
				},
				setAutoPause: async ({ machine, seconds }, ctx) => {
					await account.setAutoPause(machine, seconds, ctx);
					return null;
				},
				saveSnapshot: async ({ machine, name }, ctx) => {
					await account.saveSnapshot(machine, name, ctx);
					return null;
				},
				deleteSnapshot: async ({ snapshot, confirm }, ctx) => {
					await account.deleteSnapshot(snapshot, confirm, ctx);
					return null;
				},
				unpublish: async ({ machine, port }, ctx) => {
					await account.unpublish(machine, port, ctx);
					return null;
				},
			};
		},
		// Untraced: a new Secret's value is in `change`'s arguments, a new key's in its answer.
		{ admit: admitOwner, untraced: true },
	);
});
