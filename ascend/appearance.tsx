// Ascend's look as a section of the person's own settings: the Layout menu's choices, over whatever page shows.

import { ErrorLine, useAction } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import styles from "./ascend.module.css";
import { LookPreference } from "./look.ts";
import { Layouts } from "./menus.tsx";

export function Appearance() {
	const [look, setLook] = usePreference(LookPreference);
	const save = useAction();
	return (
		<div className={styles.appearance} data-ascend-appearance="">
			<Layouts look={look} setLook={(change) => void save.overlap((ctx) => setLook({ ...look, ...change }, ctx))} />
			<ErrorLine text={save.error} />
		</div>
	);
}
