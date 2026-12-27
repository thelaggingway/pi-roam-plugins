// Optional server-only integration. Discovery never reads transcripts, invokes a model or starts an agent.
import {
	type Ctx,
	callerKeyOf,
	forbidden,
	method,
	nul,
	obj,
	PersonId,
	type PiRoamPrincipal,
	ShareList,
	str,
	type ThingId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { labelSampler } from "../shared/label-context.ts";
import { redactSecrets } from "./acp/redact.ts";
import { type AcpSessionId, AcpSessionKind } from "./contract.ts";
import { acpPlugin } from "./plugin.ts";
import { AcpStore } from "./store.ts";

/** Metadata only. Receivers should enqueue and reauthorize with readAcp under the named person. */
export const AcpSmartHook = acpPlugin.local("smart-hook", {
	version: 1,
	params: {},
	members: {
		completed: method(obj({ person: PersonId, id: str(), revision: str() }), nul()),
	},
});

type Root = Ctx<PiRoamPrincipal>;
const denied = () => forbidden("acp: smart access unavailable");

async function target(root: Root, id: string) {
	if (!id || root.principal?.kind !== "person") throw denied();
	const person = root.principal.person;
	const callerKey = callerKeyOf({ kind: "person", person });
	const owner = await root.get(OwnerAccess, { callerKey });
	if (owner.owner.value !== true) throw denied();
	const store = await root.get(AcpStore, {});
	const thing = id as AcpSessionId;
	const rec = await store.getSession({ thing }, root);
	if (!rec) throw denied();
	const provider = await store.getProvider({ thing: rec.providerId }, root);
	if (provider?.ownerPerson !== person) throw denied();
	const workspace = rec.workspace as WorkspaceId;
	const things = await root.get(Things, {});
	const answer = await things.answerOf({ workspace, thing, callerKey }, root);
	if (answer?.kind !== AcpSessionKind.name || !answer.ticks.includes("read")) throw denied();
	const shares = await root.get(ShareList, { workspace, thing });
	const watch = await shares.list.watch(root);
	try {
		const rows = watch.value.rows;
		const sole = rows[0];
		if (
			rows.length !== 1 ||
			!sole?.owner ||
			!sole.rowHere ||
			sole.party.kind !== "person" ||
			sole.party.person !== person
		)
			throw denied();
	} finally {
		await watch.stop();
	}
	return { workspace, thing, things, providerId: rec.providerId as ThingId, transcript: rec.session.transcript };
}

export async function readAcp(root: Root, id: string) {
	const { thing, things, providerId, transcript } = await target(root, id);
	const name = await things.nameOf({ thing }, root);
	if (name === null) throw denied();
	const providerName = await things.nameOf({ thing: providerId }, root);
	// ACP does not persist a title origin. Match all exact/whitespace-normalized web/API defaults.
	const firstUser = transcript.find((item) => item.role === "user")?.text.trim() ?? "";
	const normalizedPrompt = firstUser.replace(/\s+/g, " ");
	const normalizedName = name.replace(/\s+/g, " ").trim();
	const initial = firstUser.slice(0, 64).trimEnd();
	const normalized64 = normalizedPrompt.slice(0, 64).trimEnd();
	const normalized100 = normalizedPrompt.slice(0, 100).trimEnd();
	const prefixSeed =
		normalizedPrompt !== "" &&
		normalizedName.length >= 56 &&
		normalizedPrompt.length > normalizedName.length &&
		(firstUser.startsWith(name) || normalizedPrompt.startsWith(normalizedName));
	const seed =
		(firstUser !== "" && (name === initial || name === normalized64 || name === normalized100 || prefixSeed)) ||
		name === "ACP Session" ||
		name === "ACP Thread" ||
		name.startsWith("ACP · ") ||
		(providerName && (name === `${providerName} Session` || name.startsWith(`${providerName} · `)))
			? name
			: "";
	// Locate the latest completed assistant reply and its preceding user turn (resilient to cancelled/error turns).
	let lastIdx = -1;
	for (let i = transcript.length - 1; i >= 0; i--) {
		const item = transcript[i];
		if (item?.role === "assistant" && item.status === "done") {
			lastIdx = i;
			break;
		}
	}
	if (lastIdx < 1) throw denied();
	const last = transcript[lastIdx]!;
	let request: (typeof transcript)[number] | undefined;
	for (let i = lastIdx - 1; i >= 0; i--) {
		if (transcript[i]?.role === "user") {
			request = transcript[i];
			break;
		}
	}
	if (!request || request.status !== "done") throw denied();
	const prompt = redactSecrets(request.text.trim());
	const result = redactSecrets(last.text.trim());
	const turns = transcript.filter((item) => item.role === "assistant" && item.status === "done").length;
	const prefix = `User: ${prompt.slice(0, Math.max(980, 1980 - result.length))}\nAssistant: `;
	const excerpt = prompt || result ? (prefix + result.slice(0, 2000 - prefix.length)).toWellFormed() : "";
	const sample = labelSampler();
	for (let i = 1; i < transcript.length; i++) {
		const a = transcript[i];
		if (a?.role !== "assistant" || a.status !== "done") continue;
		for (let j = i - 1; j >= 0; j--) {
			const q = transcript[j];
			if (q?.role === "user") {
				if (q.status === "done") sample.add(q.text, a.text);
				break;
			}
		}
	}
	return { name, seed, excerpt, labelContext: sample.render(name), revision: last.id, turns };
}

export async function renameAcp(root: Root, id: string, expectedName: string, newName: string): Promise<boolean> {
	const { workspace, thing, things } = await target(root, id);
	const ref = withTicks(await root.get(Workspace, { workspace }), "rename");
	if (!ref || !newName.trim() || newName.length > 200 || (await things.nameOf({ thing }, root)) !== expectedName)
		return false;
	await ref.renameThing({ thing, name: newName.trim() }, root);
	return true;
}
