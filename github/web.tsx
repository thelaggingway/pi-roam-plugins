import { BACKGROUND_CONTEXT, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useRef, useState } from "react";
import { ContextProviders, type SourceProps } from "../context-hub/contract.web.ts";
import { Inline, Lazy, Repositories } from "./contract.ts";
import { Mark } from "./icon.tsx";
import { items } from "./items.ts";
import { github } from "./plugin.ts";

const messages = github.messages({ en: { title: "GitHub" } });
const params = {} as const;
const read = ["snapshot"] as const;
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	preferenceSection(self, { name: "github", title: messages.message("title"), icon: Mark, component: Settings });
	self.contribute(ContextProviders, [
		{
			id: "github.repositories",
			title: "GitHub repositories",
			description: "Owner-only repository names. Load or refresh in Settings → GitHub.",
			icon: Mark,
			category: "development",
			surfaces: ["home", "session", "acp"],
			inline: true,
			localQuery: true,
			source: Source,
		},
	]);
});
function useOwner() {
	const me = useMe();
	return me?.kind === "person" && me.owner;
}
function useDirectory() {
	const hold = useHeld(Repositories, params, read);
	const held = hold.kind === "ready" ? hold.held : undefined;
	return { held, snapshot: held?.data.snapshot, action: useAction(held), loading: hold.kind === "loading" };
}
function Settings() {
	return useOwner() ? <Controls /> : <p>Only the Pi owner can manage the GitHub directory.</p>;
}
function Controls() {
	const { held, snapshot, action, loading } = useDirectory();
	const [inline, setInline] = usePreference(Inline);
	const [lazy, setLazy] = usePreference(Lazy);
	const [error, setError] = useState("");
	if (!held || !snapshot) return <p>{loading ? "Loading…" : "GitHub directory unavailable."}</p>;
	return (
		<div data-github-settings="" style={{ display: "grid", gap: "12px" }}>
			<p>
				Read repository names, visibility and short descriptions using the host’s GitHub.com CLI sign-in. Includes
				private repositories. Only the Pi owner can browse this ten-minute list. Review references before sending to
				a shared chat or agent.
			</p>
			<p>
				{snapshot.expires
					? `${snapshot.repos.length} ${snapshot.repos.length === 1 ? "repository" : "repositories"} · expires ${new Date(snapshot.expires).toLocaleTimeString()}`
					: "No cached directory."}{" "}
				{snapshot.notice}
			</p>
			<div>
				<button
					type="button"
					disabled={action.pending}
					onClick={() => void action.run((ctx) => held.plain.refresh({ lazy: false }, ctx))}
				>
					{action.pending ? "Working…" : snapshot.expires ? "Refresh repositories" : "Load repositories"}
				</button>{" "}
				<button
					type="button"
					disabled={action.pending}
					onClick={() => void action.run((ctx) => held.plain.clear({}, ctx))}
				>
					Clear
				</button>
			</div>
			<label>
				<input
					type="checkbox"
					checked={inline}
					onChange={(e) => {
						setError("");
						void setInline(e.currentTarget.checked, BACKGROUND_CONTEXT).catch(() =>
							setError("Could not save preference."),
						);
					}}
				/>{" "}
				Suggest cached repositories when typing @ in Pi and ACP
			</label>
			<label>
				<input
					type="checkbox"
					disabled={!inline}
					checked={lazy}
					onChange={(e) => {
						setError("");
						void setLazy(e.currentTarget.checked, BACKGROUND_CONTEXT).catch(() =>
							setError("Could not save preference."),
						);
					}}
				/>{" "}
				Load missing or expired lists on the first inline lookup. No polling or sending search text.
			</label>
			<p>
				Try @github or a repository name. Selecting it inserts @github:owner/repo as text. Clear the list before
				changing CLI accounts.
			</p>
			<ErrorLine text={error || action.error} />
		</div>
	);
}
function Source(props: SourceProps) {
	const owner = useOwner();
	const [inline] = usePreference(Inline);
	const enabled = owner && (!props.inline || inline);
	const { report } = props;
	useEffect(() => {
		if (!enabled)
			report({ items: [], notice: owner ? "Enable suggestions in Settings → GitHub." : "Owner access required." });
	}, [enabled, owner, report]);
	return enabled ? <Directory {...props} /> : null;
}
function Directory({ query, inline, report }: SourceProps) {
	const { snapshot, held, action, loading } = useDirectory();
	const [lazy] = usePreference(Lazy);
	const checked = useRef(false);
	useEffect(() => {
		if (!inline || !lazy || !held || !snapshot || checked.current) return;
		checked.current = true;
		if (!snapshot.expires && !snapshot.blocked) void action.run((ctx) => held.plain.refresh({ lazy: true }, ctx));
	}, [inline, lazy, held, snapshot, action]);
	useEffect(() => {
		if (!snapshot) {
			report({ items: [], loading, notice: loading ? undefined : "Directory unavailable." });
			return;
		}
		report({
			items: items(snapshot.repos, query),
			notice: snapshot.notice || (!snapshot.expires ? "Load repositories in Settings → GitHub." : undefined),
		});
	}, [snapshot, query, report, loading]);
	return null;
}
