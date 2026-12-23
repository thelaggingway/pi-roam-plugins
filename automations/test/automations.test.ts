import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, person, refused, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { AutomationsHub } from "../contract.ts";
import { computeNextRunAt, convertTimeOfDayBetweenZones, zonedPartsOf } from "../schedule.ts";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

describe("automations timezone & schedule math", () => {
	it("computes DST-aware Sydney weekday runs and converts accurately to IST", () => {
		// Dec 23 2026 is AEDT (UTC+11) in Sydney and IST (UTC+5:30) in India -> 5h30m difference!
		const refUtc = Date.parse("2026-12-23T00:00:00Z"); // 11:00 AEDT Wed Dec 23
		const nextUtc = computeNextRunAt(
			{ type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
			"Australia/Sydney",
			refUtc,
		);
		assert.ok(nextUtc !== null);
		const syd = zonedPartsOf(nextUtc, "Australia/Sydney");
		assert.equal(syd.day, 24);
		assert.equal(syd.hour, 9);
		assert.equal(syd.minute, 0);

		const ist = zonedPartsOf(nextUtc, "Asia/Kolkata");
		assert.equal(ist.day, 24);
		assert.equal(ist.hour, 3);
		assert.equal(ist.minute, 30);

		const converted = convertTimeOfDayBetweenZones("09:00", "Australia/Sydney", "Asia/Kolkata", refUtc);
		assert.ok(converted !== null);
		assert.equal(converted.timeOfDay, "03:30");
		assert.equal(converted.dayDelta, 0);

		// Early morning Sydney (02:00 AEDT) maps to previous day 20:30 IST.
		const prevDay = convertTimeOfDayBetweenZones("02:00", "Australia/Sydney", "Asia/Kolkata", refUtc);
		assert.ok(prevDay !== null);
		assert.equal(prevDay.timeOfDay, "20:30");
		assert.equal(prevDay.dayDelta, -1);
	});

	it("handles AEST (winter UTC+10) DST shift automatically", () => {
		// July 15 2026 is AEST (UTC+10) in Sydney and IST (UTC+5:30) -> 4h30m difference!
		const winterUtc = Date.parse("2026-07-15T00:00:00Z");
		const converted = convertTimeOfDayBetweenZones("09:00", "Australia/Sydney", "Asia/Kolkata", winterUtc);
		assert.ok(converted !== null);
		assert.equal(converted.timeOfDay, "04:30");
		assert.equal(converted.dayDelta, 0);
	});
});

describe("automations server CRUD, authorization, and runNow execution", () => {
	let srv: TestServer;
	let pi: WorkspaceId;

	beforeEach(async () => {
		srv = await testServer({ plugins: [REPO_ROOT] }, context);
		pi = await srv.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			try {
				return await things.pi({}, ctx);
			} finally {
				things.release();
			}
		}, context);
	});

	afterEach(async () => {
		await srv.close(context);
	});

	it("allows owner & exclusive worker CRUD, blocks non-owner, and spawns a real session on runNow", async () => {
		const alice = await owner(srv, context);
		const bob = await person(srv, { name: "Bob", in: [pi], role: "editor" }, context);

		const aliceClient = await srv.client(alice, context);
		let createdId = "";

		await aliceClient.root(async (ctx) => {
			const hub = await ctx.get(AutomationsHub, {});
			try {
				const created = await hub.create(
					{
						name: "Morning CI check",
						prompt: "Check CI status and summarize failures.",
						timezone: "Australia/Sydney",
						secondaryTimezone: "Asia/Kolkata",
						schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
					},
					ctx,
				);
				createdId = created.id;
				assert.equal(created.enabled, true);
				assert.ok(created.nextRunAt !== null);

				// Manual runNow spawns a real Pi Roam SessionWorkspace and submits the prompt!
				const run = await hub.runNow({ id: createdId, trigger: "manual" }, ctx);
				assert.equal(run.status, "launched", `Expected launched, got error: ${run.error}`);
				assert.ok(run.sessionId.length > 0);

				const runs = await hub.listRuns({ automationId: createdId }, ctx);
				assert.equal(runs.length, 1);
				assert.equal(runs[0]?.sessionId, run.sessionId);
			} finally {
				hub.release();
			}
		}, context);

		// Non-owner Bob is refused.
		const bobClient = await srv.client(bob, context);
		await bobClient.root(async (ctx) => {
			const hub = await ctx.get(AutomationsHub, {});
			try {
				await refused(
					hub.create(
						{
							name: "Evil cron",
							prompt: "nope",
							schedule: { type: "interval", everyMinutes: 30 },
						},
						ctx,
					),
				);
			} finally {
				hub.release();
			}
		}, context);

		// Exclusive owner session worker CAN update & toggle automations.
		const sessionId = (await aliceClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: pi });
			try {
				return (await ws.makeWorkspace!({ kind: SessionWorkspace.name, name: "Agent", input: {} }, ctx)).workspace;
			} finally {
				ws.release();
			}
		}, context)) as SessionId;
		await aliceClient.root(async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: sessionId });
			try {
				await ws.setPrivate!({ private: true }, ctx);
			} finally {
				ws.release();
			}
		}, context);

		const workerClient = await srv.client({ kind: "worker", session: sessionId }, context);
		await workerClient.root(async (ctx) => {
			const hub = await ctx.get(AutomationsHub, {});
			try {
				const paused = await hub.update({ id: createdId, enabled: false }, ctx);
				assert.equal(paused.enabled, false);
				assert.equal(paused.nextRunAt, null);
			} finally {
				hub.release();
			}
		}, context);
	});
});
