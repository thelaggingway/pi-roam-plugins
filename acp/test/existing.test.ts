import assert from "node:assert/strict";
import { test } from "node:test";
import { existingSession } from "../existing.ts";

test("only accept a canonical same-origin native main Pi URL", () => {
	const origin = "https://pi.example:8888";
	const id = "01a2b0d1-89f1-774f-832d-223d73a37aef";
	const url = `${origin}/-/session/${id}`;
	assert.equal(existingSession(url, origin), id);
	assert.equal(existingSession(`${url}?app=ascend.app`, origin), id);
	for (const bad of [
		`${url}?app=unrelated`,
		id,
		url.replace(origin, "https://elsewhere"),
		url.replace(origin, `${origin}@elsewhere`),
		url.replace("session", "acp"),
		url.replace("session", "acp/../session"),
		url.replace(id, "-".repeat(36)),
		`${url}/helper`,
		`${url}?`,
		`${url}#fragment`,
	])
		assert.equal(existingSession(bad, origin), undefined);
});
