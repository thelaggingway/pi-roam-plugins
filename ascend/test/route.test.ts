import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sessionOf, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ascendRoute, HOME, SETTINGS, sessionSpot, spotAt } from "../route.ts";

describe("Ascend workspace arrivals", () => {
	const workspace = uuidv7() as WorkspaceId;
	const focus = { kind: "workspace", workspace } as const;
	const path = [{ workspace, kind: SessionWorkspace.name }];
	it("shows the same session for a focused workspace and an explicit app piece", () => {
		const to = sessionSpot(sessionOf(workspace));
		assert.deepEqual(spotAt(HOME, focus, path), to);
		assert.deepEqual(ascendRoute.parse(ascendRoute.format(to))?.value, to);
	});
	it("leaves Home, projects, explicit settings and other threads unambiguous", () => {
		assert.equal(spotAt(HOME, null, []), HOME);
		assert.equal(spotAt(HOME, focus, [{ workspace, kind: Project.name }]), HOME);
		assert.equal(spotAt(SETTINGS, focus, path), SETTINGS);
		const next = sessionSpot(sessionOf(uuidv7() as WorkspaceId));
		assert.equal(spotAt(next, focus, path), next);
	});
});
