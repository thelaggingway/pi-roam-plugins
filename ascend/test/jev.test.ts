import assert from "node:assert/strict";
import { it } from "node:test";
import { classify } from "../jev.ts";
import type { SmartConfig } from "../smart-config.ts";

const config: SmartConfig = {
	titles: false,
	labels: true,
	threshold: 0.85,
	limit: 2,
	rules: ["Research", "Disabled", "AI", "Design", "Testing"].map((name) => ({
		name,
		enabled: name !== "Disabled",
		description: `About ${name}`,
	})),
};

it("sends enabled rules together and ranks only known labels with inclusive threshold", async (t) => {
	const request = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		assert.equal(url, "https://api.typesafe.ai/v1/systemone");
		assert.equal(init.method, "POST");
		assert.equal(new Headers(init.headers).get("authorization"), "Bearer fake-key");
		assert.equal(init.redirect, "error");
		const body = JSON.parse(String(init.body));
		assert.equal(body.model, "jev-latest");
		assert.deepEqual(body.state, { conversation: "excerpt" });
		assert.equal(Object.keys(body.questions).length, 4);
		assert.equal(body.questions.label_1.type, "noul");
		assert.equal(body.questions.label_1.instructions.description, "About AI");
		assert.doesNotMatch(String(init.body), /Disabled|fake-key/);
		return Response.json({
			answers: Object.fromEntries(
				[0.85, 0.97, 0.84, 0.85, 1].map((noul, i) => [`label_${i}`, { type: "noul", noul }]),
			),
		});
	});
	assert.deepEqual(await classify("fake-key", "excerpt", config), ["AI", "Research"]);
	assert.equal(request.mock.callCount(), 1);
	assert.deepEqual(await classify("fake-key", "excerpt", { ...config, limit: 5 }), ["AI", "Research", "Testing"]);
});

it("does not send disabled, empty or unauthenticated requests", async (t) => {
	const request = t.mock.method(globalThis, "fetch", async () => Response.json({}));
	for (const options of [{ labels: false }, { rules: [] }, { limit: 0 }])
		assert.deepEqual(await classify("fake-key", "excerpt", { ...config, ...options }), []);
	assert.deepEqual(await classify("fake-key", " ", config), []);
	await assert.rejects(classify(" ", "excerpt", config), /Missing Jev/);
	assert.equal(request.mock.callCount(), 0);
});

it("rejects incomplete or invalid results rather than clearing labels; redacts failures", async (t) => {
	const run = () => classify("fake-key", "excerpt", config);
	const request = t.mock.method(globalThis, "fetch", async () => new Response("sensitive", { status: 429 }));
	await assert.rejects(run(), { message: "Jev HTTP 429" });
	request.mock.mockImplementation(async () => {
		throw new Error("sensitive");
	});
	await assert.rejects(run(), { message: "Jev request failed" });
	for (const noul of [1.5, -1, "1", null, 0.95]) {
		request.mock.mockImplementation(async () => Response.json({ answers: { label_0: { type: "noul", noul } } }));
		await assert.rejects(run(), { message: "Invalid Jev response" });
	}
});
