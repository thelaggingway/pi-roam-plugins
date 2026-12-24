import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { RunEndApi } from "@earendil-works/pi-roam/v1/worker";
import { createBoundlessWorker } from "../boundless.worker.ts";
import { TITLE_MODEL } from "../smart-title.ts";

const choice = { provider: "test-boundless", model: TITLE_MODEL };
function fake(title: string): RunEndApi["models"] {
	return {
		getAvailable: async () => [{ provider: choice.provider, id: choice.model }],
		streamSimple: () => ({ result: async () => ({ stopReason: "stop", content: [{ type: "text", text: title }] }) }),
	} as unknown as RunEndApi["models"];
}

it("fails closed before binding and after a request expires; reads the current harness on each call", async () => {
	const bridge = createBoundlessWorker();
	const title = () => bridge.title(choice, "excerpt", BACKGROUND_CONTEXT);
	assert.equal(await title(), undefined);
	const controller = new AbortController();
	bridge.beforeRequest({ models: fake("First Request") }, withAbortSignal(controller.signal, BACKGROUND_CONTEXT));
	assert.equal(await title(), "First Request");
	controller.abort();
	assert.equal(await title(), undefined);
	let text = "First Answer";
	bridge.bind({
		get models() {
			return fake(text);
		},
	});
	assert.equal(await title(), text);
	text = "New Provider Configuration";
	assert.equal(await title(), text);
	const pending = title();
	bridge.bind(undefined);
	bridge.bind({ models: fake("Another Harness") });
	assert.equal(await pending, undefined);
	assert.equal(await title(), "Another Harness");
});
