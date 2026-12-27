import {
	type Ctx,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	sessionOf,
	until,
	uuidv7,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { SmartConfig } from "./smart-config.ts";
import { resolveTitleModel } from "./smart-title.server.ts";

// A private, named session, created on the owner's explicit save only. No conversation excerpts go in its transcript.
export async function provision(
	runtime: ServerRuntime,
	person: PersonId,
	root: Ctx<PiRoamPrincipal>,
	resolve = resolveTitleModel,
	cfg?: Pick<SmartConfig, "model">,
) {
	const workspace = await (await root.get(Things, {})).pi({}, root);
	const catalog = await root.get(SessionModels, { workspace, agents: "new" });
	await until(catalog.complete, Boolean, root);
	if (!catalog.list) throw invalid("args", "Cannot list models for a new worker.");
	const rows = await catalog.list({}, root);
	return runtime.host.root(
		async (owner) => {
			const choice = await resolve(owner, person, cfg);
			if (!choice)
				throw invalid(
					"args",
					"Select a Utility model in Smart Settings (or set the Composer preset @qwen4-bless) first.",
				);
			const offered = rows.filter(
				(p) =>
					(!choice.provider || p.provider === choice.provider) && p.models.some((m) => m.model === choice.model),
			);
			const row = offered[0];
			const model = row?.models.find((m) => m.model === choice.model);
			if (offered.length !== 1 || !model || !row)
				throw invalid("args", "Check the provider for the selected Smart utility model.");
			const ws = await owner.get(Workspace, { workspace });
			if (!ws.makeWorkspace) throw invalid("args", "Cannot make a private worker here.");
			const session = sessionOf(
				(
					await ws.makeWorkspace(
						{
							kind: SessionWorkspace.name,
							name: "Smart titles & labels",
							input: {
								shared: false,
								location: null,
								model: { provider: row.provider, model: model.model, thinking: "off" },
							},
						},
						owner,
					)
				).workspace,
			);
			const conv = await owner.get(AgentConversation, { session, conversation: ROOT_MAIN });
			if (!conv.submit) throw invalid("args", "Worker created, but could not start. Select it manually.");
			await conv.submit(
				{
					parts: [
						"Initialize the Ascend title worker. Reply only with Ready. Do not use tools or take any other action.",
					],
					whenBusy: "followUp",
					requestId: uuidv7(),
				},
				owner,
			);
			return session;
		},
		root,
		{ principal: { kind: "person", person, name: "Owner" } },
	);
}
