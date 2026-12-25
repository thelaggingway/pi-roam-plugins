import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	Component,
	createContext,
	memo,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import { type EffortRows, type EffortSource, EffortSources } from "./effort-contract.web.ts";
import { type Efforts, indexEfforts } from "./efforts.ts";

const Context = createContext<Efforts | null>(null);
const EMPTY: Efforts = new Map();
export const useEfforts = () => useContext(Context) ?? EMPTY;
const NONE: readonly EffortSource[] = [];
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
const Feed = memo(function Feed({
	source,
	publish,
}: {
	source: EffortSource;
	publish: (source: EffortSource, rows: EffortRows) => void;
}) {
	const report = useCallback((rows: EffortRows) => publish(source, rows), [source, publish]);
	const Source = source.component;
	return (
		<Isolate failed={() => report([])}>
			<Source report={report} />
		</Isolate>
	);
});

/** Nested pickers in Settings reuse the same reports. No subscription on closed picker triggers. */
export function EffortBoundary({ children }: { children: ReactNode }) {
	const parent = useContext(Context);
	const sources = useRegistry(EffortSources) ?? NONE;
	if (parent || !sources.length) return children;
	return <Reports sources={sources}>{children}</Reports>;
}
function Reports({ sources, children }: { sources: readonly EffortSource[]; children: ReactNode }) {
	const [reports, set] = useState(() => new Map<EffortSource, EffortRows>());
	const publish = useCallback(
		(source: EffortSource, rows: EffortRows) => set((old) => new Map(old).set(source, rows)),
		[],
	);
	const index = useMemo(() => indexEfforts(sources.map((s) => reports.get(s) ?? [])), [sources, reports]);
	const [expired, setExpired] = useState<readonly EffortSource[]>();
	const pending = sources.some((s) => !reports.has(s));
	useEffect(() => {
		if (!pending) return;
		const timer = setTimeout(() => setExpired(sources), 3000);
		return () => clearTimeout(timer);
	}, [pending, sources]);
	return (
		<>
			{sources.map((source) => (
				<Feed key={source.id} source={source} publish={publish} />
			))}
			<Context.Provider value={index}>
				{pending && expired !== sources ? <small>Checking reasoning levels…</small> : children}
			</Context.Provider>
		</>
	);
}
