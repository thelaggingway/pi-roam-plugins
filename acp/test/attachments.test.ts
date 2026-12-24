import assert from "node:assert/strict";
import { it } from "node:test";
import { AcpClient } from "../acp/client.ts";
import { maxBytes, preparePrompt, quoteDraft } from "../attachments.ts";

it("quotes every line and preserves the draft", () => {
	assert.equal(quoteDraft("Draft", "a\r\n\nb"), "Draft\n> a\n> \n> b\n\n");
});
it("keeps ordinary prompts unchanged and includes UTF-8 text files even without a draft", async () => {
	assert.deepEqual(await preparePrompt(" ok ", []), { text: "ok" });
	assert.deepEqual(await preparePrompt("", [new File(["héllo"], "notes.md")]), {
		text: "[File: notes.md]\nhéllo\n[End file]",
	});
	await assert.rejects(preparePrompt("", [new File(["\0binary"], "data.bin")]), /UTF-8/);
	await assert.rejects(preparePrompt("", [new File([new Uint8Array(maxBytes + 1)], "huge")]), /1.5 MiB/);
	await assert.rejects(preparePrompt("a".repeat(200000), [new File(["b"], "a")]), /200,000/);
	await assert.rejects(preparePrompt("", Array(5).fill(new File(["x"], "x"))), /4 files/);
});
it("negotiates image support and sends only validated image blocks", async () => {
	const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
	const payload = await preparePrompt("", [
		new File([Buffer.from(data, "base64")], "clip.png", { type: "image/png" }),
	]);
	assert.equal(payload.text, "[Image: clip.png]");
	for (const image of [false, true]) {
		let receive: (line: string) => void = () => {};
		const prompts: unknown[] = [];
		const client = new AcpClient({
			closed: false,
			stderrTail: () => "",
			close: async () => {},
			onLine(fn) {
				receive = fn;
				return () => {};
			},
			onClose: () => () => {},
			write(line) {
				const { method, id, params } = JSON.parse(line);
				if (method === "session/prompt") prompts.push(params.prompt);
				const result =
					method === "initialize"
						? { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image } } }
						: { stopReason: "end_turn" };
				queueMicrotask(() => receive(JSON.stringify({ jsonrpc: "2.0", id, result })));
			},
		});
		await client.initialize({ name: "acp-test", version: "0.1.0" });
		if (!image) {
			await assert.rejects(client.prompt("s", payload.text, payload.images), /does not support/);
			assert.equal(prompts.length, 0);
			continue;
		}
		await assert.rejects(client.prompt("s", "bad", [{ mimeType: "image/jpeg", data }]), /Invalid/);
		await client.prompt("s", payload.text, payload.images);
		assert.deepEqual(prompts, [
			[
				{ type: "text", text: payload.text },
				{ type: "image", mimeType: "image/png", data },
			],
		]);
	}
});
