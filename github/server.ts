import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type Admission, allow, constant, defineFacet, deny } from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Inline, Lazy, Repositories, type Snapshot } from "./contract.ts";
import { Directory } from "./directory.ts";

const run = promisify(execFile);
// Fixed GET only. No query, repository name, file path or other user input reaches gh.
async function page(number: number) {
	const { stdout } = await run(
		"gh",
		[
			"api",
			"--hostname",
			"github.com",
			"--method",
			"GET",
			`user/repos?visibility=all&affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page=${number}`,
			"--jq",
			"map({id,full_name,visibility,description})",
		],
		{
			timeout: 12000,
			maxBuffer: 1024 * 1024,
			windowsHide: true,
			env: {
				...process.env,
				GH_PROMPT_DISABLED: "1",
				GH_NO_UPDATE_NOTIFIER: "1",
				GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
			},
		},
	);
	return stdout;
}
export default defineFacet((host, self) => {
	self.contribute(Preferences, [Inline, Lazy]);
	const directories = new Map<string, Directory>();
	host.serve(
		Repositories,
		(_params, _principal, { owner }, scope) => {
			const directory = directories.get(owner) ?? new Directory(page);
			directories.set(owner, directory);
			const snapshot = scope.writable<Snapshot>(directory.snapshot());
			let unwatch: (() => void) | undefined;
			scope.open(
				async () => {
					unwatch = directory.watch((next) => snapshot.set(next));
				},
				() => unwatch?.(),
			);
			return {
				snapshot: scope.derive([snapshot], ([next]) => next),
				refresh: ({ lazy }) => directory.refresh(lazy),
				clear: async () => {
					directory.clear();
					return true;
				},
			};
		},
		{
			admit: (_params, principal, scope) => {
				const message = "GitHub repository discovery is owner only.";
				if (principal.kind !== "person") return constant(deny(message));
				const access = scope.get(OwnerAccess, { callerKey: callerKey(principal) });
				return scope.derive(
					[access.owner],
					([isOwner]): Admission<{ owner: string }> =>
						isOwner ? allow({ owner: principal.person }) : deny(message),
				);
			},
		},
	);
});
