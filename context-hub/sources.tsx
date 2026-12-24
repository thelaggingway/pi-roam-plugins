import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import type { TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { Component, memo, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ranked } from "./catalog.ts";
import {
	type CompleteProps,
	type Completion,
	type ContextProvider,
	ContextProviders,
	type ContextReport,
	type SourceProps,
} from "./contract.web.ts";

const NONE: readonly ContextProvider[] = [];
export function useProviders(surface: SourceProps["surface"]) {
	const registry = useRegistry(ContextProviders) ?? NONE;
	return useMemo(() => registry.filter((p) => p.surfaces.includes(surface)), [registry, surface]);
}
class Isolate extends Component<{ children: ReactNode; failed: () => void }> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	componentDidCatch() {
		this.props.failed();
	}
	render() {
		return this.state.failed ? null : this.props.children;
	}
}
type FeedProps = Omit<SourceProps, "report"> & {
	readonly provider: ContextProvider;
	readonly publish: (id: string, result: ContextReport | undefined) => void;
};
export const Feed = memo(function Feed({ provider, publish, ...props }: FeedProps) {
	const report = useCallback((result: ContextReport) => publish(provider.id, result), [provider.id, publish]);
	useEffect(() => () => publish(provider.id, undefined), [publish, provider.id]);
	const Source = provider.source;
	return (
		<Isolate failed={() => report({ items: [], notice: "This provider is unavailable." })}>
			<Source {...props} report={report} />
		</Isolate>
	);
});
export function useReports() {
	const [reports, set] = useState<ReadonlyMap<string, ContextReport>>(() => new Map());
	const publish = useCallback(
		(id: string, result: ContextReport | undefined) =>
			set((old) => {
				if (old.get(id) === result) return old;
				const next = new Map(old);
				if (result) next.set(id, result);
				else next.delete(id);
				return next;
			}),
		[],
	);
	return { reports, publish };
}
export function Complete({ query, receive, ...where }: CompleteProps) {
	const all = useProviders(where.surface);
	const active = query.trim().length >= 2;
	const providers = useMemo(() => (active ? all.filter((p) => p.inline && !p.explicit) : NONE), [all, active]);
	const { reports, publish } = useReports();
	useEffect(() => {
		const items = ranked(providers, reports, query)
			.flatMap(({ item, key, provider, score }) =>
				item.text && score >= 50 && item.text.length <= 512 && !/[\r\n]/.test(item.text)
					? [
							{
								key,
								label: item.label,
								hint: provider.title,
								insert: item.text,
								score,
								...(where.surface === "acp" && provider.icon ? { icon: provider.icon } : {}),
							},
						]
					: [],
			)
			.slice(0, 12);
		receive(query, items);
	}, [providers, query, reports, receive, where.surface]);
	return (
		<>
			{providers.map((provider) => (
				<Feed
					{...where}
					key={provider.id}
					provider={provider}
					inline
					query={provider.localQuery ? query : ""}
					publish={publish}
				/>
			))}
		</>
	);
}
export function NativeComplete({ where, query, report }: TextSourceProps) {
	const receive = useCallback(
		// Pi spaces chips automatically, but a plain text completion must supply its own trailing space.
		(query: string, items: readonly Completion[]) =>
			report({ query, items: items.map((item) => ({ ...item, insert: `${item.insert.trimEnd()} ` })), done: true }),
		[report],
	);
	return (
		<Complete
			key={where.workspace}
			surface={where.session ? "session" : "home"}
			workspace={where.workspace}
			session={where.session}
			conversation={where.conversation}
			query={query}
			receive={receive}
		/>
	);
}
