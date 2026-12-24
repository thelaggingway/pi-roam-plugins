import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, person, refused, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Repositories } from "../contract.ts";

it("admits the owner only and starts empty without running gh", async () => {
	const srv = await testServer({ plugins: ["."] }, context);
	try {
		const store = await thingsStore(srv.host, context);
		const alice = await owner(srv, context);
		const bob = await person(srv, { name: "Visitor", in: [store.pi], role: "editor" }, context);
		await (await srv.client(bob, context)).root(async (ctx) => {
			await refused(ctx.get(Repositories, {}));
		}, context);
		await (await srv.client(alice, context)).root(async (ctx) => {
			const handle = await ctx.get(Repositories, {});
			try {
				assert.deepEqual(handle.snapshot.value.repos, []);
				assert.equal(handle.snapshot.value.expires, 0);
			} finally {
				handle.release();
			}
		}, context);
	} finally {
		await srv.close(context);
	}
});
