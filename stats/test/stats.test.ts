// The figures' arithmetic, and the recorder on a real Pi: a response reported twice counts once, a worker writes its own
// session only, and the report sums sessions for the owner alone.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, epochOf, until } from "@earendil-works/pi-roam/v1";
import {
	ids,
	owner as machineOwner,
	person,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { HostResources, type ResponseRow, StatsHistory, StatsRecorder, UNKNOWN } from "../contract.ts";
import { bucketStart, cacheHitRate, covered, meanTtft, niceTop, tokensPerSecond } from "../figures.ts";
import { duration, money, percent, tokens } from "../format.ts";
import { answerTimings, totalsOf, turnsOf } from "../turns.ts";
import { recordedRow } from "./response.ts";

const session = ids.workspace("s1") as unknown as ResponseRow["session"];
const other = ids.workspace("s2") as unknown as ResponseRow["session"];
const at = Date.parse("2026-12-22T10:30:00Z");
const row = (id: string, more: Partial<ResponseRow> = {}) => recordedRow(session, at, id, more);
describe("the figures", () => {
	it("matches exact answer times, using first request TTFT and measured throughput across tool rounds", () => {
		const rows = [
			row("start", { ttftMs: 800, toolCalls: 1 }),
			row("end", { at: epochOf(at + 1), output: 136, ttftMs: 50 }),
			row("other", { turn: "other", at: epochOf(at + 2), durationMs: 0, ttftMs: UNKNOWN }),
		];
		const map = answerTimings(rows);
		assert.equal(map.get(at + 1), "0.8s TTFT · 84 tok/s");
		assert.equal(map.has(at + 2), false);
		assert.equal(map.has(at + 3), false);
		const duplicate = [...rows, row("helper", { conversation: "2", at: epochOf(at + 1), ttftMs: UNKNOWN })];
		assert.equal(answerTimings(duplicate).has(at + 1), false);
		assert.equal(answerTimings(duplicate, "2").get(at + 1), "100 tok/s");
		assert.equal(answerTimings([row("partial", { durationMs: 0, ttftMs: 42 })]).get(at), "42ms TTFT");
	});
	it("measures speed over response time, and leaves out what nobody measured", () => {
		const totals = totalsOf([row("a"), row("b", { durationMs: 0, ttftMs: UNKNOWN })]);
		assert.equal(tokensPerSecond(totals), 100);
		assert.equal(meanTtft(totals), 500);
		assert.equal(cacheHitRate(totals), 0.75);
		assert.equal(cacheHitRate({ input: 0, cacheRead: 0, cacheWrite: 0 }), undefined);
	});
	it("counts overlapping tool calls once", () => {
		assert.equal(
			covered([
				{ start: 0, end: 10 },
				{ start: 5, end: 12 },
				{ start: 20, end: 25 },
				{ start: 21, end: 22 },
			]),
			17,
		);
	});
	it("groups responses by the message they answer", () => {
		const turns = turnsOf([row("a"), row("b", { contextTokens: 900 }), row("c", { turn: "t2" })]);
		assert.deepEqual(
			turns.map((turn) => [turn.turn, turn.totals.responses, turn.contextTokens]),
			[
				["t1", 2, 900],
				["t2", 1, 600],
			],
		);
	});
	it("starts a day at the reader's midnight", () => {
		const berlin = bucketStart(Date.parse("2026-12-22T23:30:00Z"), { bucket: "day", offsetMinutes: -60 });
		assert.equal(new Date(berlin).toISOString(), "2026-12-22T23:00:00.000Z");
	});
	it("writes figures people read", () => {
		assert.deepEqual([tokens(6406), tokens(12_400), tokens(1_048_576)], ["6,406", "12.4K", "1.05M"]);
		assert.deepEqual([money(0), money(0.000184), money(1.239)], ["$0", "$0.000184", "$1.24"]);
		assert.deepEqual([duration(85), duration(1234), duration(125_000)], ["85 ms", "1.2 s", "2m 05s"]);
		assert.deepEqual([percent(0.0004), percent(0.0061), percent(0.94)], ["<0.1%", "0.6%", "94%"]);
		assert.deepEqual([niceTop(0), niceTop(0.0022), niceTop(26_000)], [0, 0.0025, 50_000]);
	});
});

describe("the recorder", () => {
	let t: TestServer;
	before(async () => {
		t = await testServer({ plugins: [fileURLToPath(new URL("../../", import.meta.url))] }, context);
	});
	after(() => t?.close(context));

	it("keeps one row per response, its tool time with it, and reports to the owner alone", async () => {
		const worker = await t.client({ kind: "worker", session }, context);
		await worker.root(async (ctx) => {
			const recorder = await ctx.get(StatsRecorder, { session });
			await recorder.record(row("a"), ctx);
			await recorder.tools(
				{
					id: "a",
					conversation: "main",
					toolMs: 70,
					toolCalls: 2,
					spans: [
						{ toolName: "bash", durationMs: 55, isError: false, at: epochOf(at + 55) },
						{ toolName: "read", durationMs: 15, isError: false, at: epochOf(at + 70) },
					],
				},
				ctx,
			);
			await recorder.record(row("a"), ctx);
			await recorder.record(row("b", { at: epochOf(at + 1000) }), ctx);
			await assert.rejects(recorder.record(row("c", { session: other }), ctx));
			await assert.rejects(ctx.get(StatsRecorder, { session: other }));
		}, context);
		const owner = await t.client(await machineOwner(t, context), context);
		await owner.root(async (ctx) => {
			const history = await ctx.get(StatsHistory, {});
			await until(history.revision, (revision) => revision > 0, within("the rows", ctx));
			const report = await history.report({ since: epochOf(at - 1), bucket: "hour", offsetMinutes: 0 }, ctx);
			assert.equal(report.totals.responses, 2);
			assert.equal(report.totals.toolMs, 70, "a repeated report keeps the tool time");
			assert.deepEqual(
				report.buckets.map(({ start }) => new Date(start).toISOString()),
				["2026-12-22T10:00:00.000Z"],
			);
			assert.equal(report.sessionCount, 1);
			const host = await ctx.get(HostResources, {});
			const snap = await host.sample({}, ctx);
			assert.ok(snap.memTotalBytes > 0 && snap.cpuCores >= 1);
		}, context);
		const ann = await t.client(await person(t, { name: "Ann" }, context), context);
		await ann.root(async (ctx) => {
			await assert.rejects(ctx.get(StatsHistory, {}));
			await assert.rejects(ctx.get(HostResources, {}));
		}, context);
	});
});
