import { randomUUID } from "node:crypto";
import type { Ctx, PiRoamPrincipal, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Preset } from "../composer/presets.ts";
import type { PiPlacement } from "./contract.ts";
import { type Child, launch, readChild, sendChild, stopChild } from "./delegate.server.ts";
import { type DelegationInfo, maxChildren, type Proposal, proposal } from "./orchestration.ts";
import { openProposals } from "./proposal-mcp.server.ts";

type Job = { child: Child; handle: string; name: string; preset: string; busy: boolean };
type Pending = { expires: number; value: Proposal; finish: (message: string) => void };
// One explicitly armed prompt at a time. The CLI can only submit untrusted proposals;
// the real action runs in the reviewing person's fresh Chord call, not in the MCP process.
export class Delegation {
	readonly children = new Map<string, Job>();
	readonly pending = new Map<string, Pending>();
	private generation = 0;
	private launches = 0;
	private requests = 0;
	private closeTool: (() => void) | undefined;
	private deadline: ReturnType<typeof setTimeout> | undefined;
	active = false;
	readonly person: string;
	constructor(person: string) {
		this.person = person;
	}
	info(): DelegationInfo {
		return {
			active: this.active,
			pending: [...this.pending.values()].map((r) => r.value),
			children: [...this.children.values()].map(({ child, ...meta }) => ({ ...child, ...meta })),
		};
	}
	async open() {
		if (this.active) throw new Error("Delegation already in progress.");
		const generation = ++this.generation;
		this.active = true;
		this.requests = 0;
		try {
			const tool = await openProposals((raw) => this.request(generation, raw));
			if (this.generation !== generation) {
				tool.close();
				throw new Error("Delegation revoked.");
			}
			this.closeTool = tool.close;
			this.deadline = setTimeout(() => this.close(), 15 * 60_000);
			this.deadline.unref();
			return tool.server;
		} catch (error) {
			this.close();
			throw error;
		}
	}
	localRequest() {
		const generation = this.generation;
		return (raw: unknown) => this.request(generation, raw);
	}
	private async request(generation: number, raw: unknown): Promise<string> {
		if (this.generation !== generation || !this.active || ++this.requests > 32)
			return "Denied: delegation closed or request limit reached.";
		if ((raw as { action?: unknown } | null)?.action === "list")
			return JSON.stringify(
				[...this.children.values()].map(({ handle, preset, busy }) => ({ handle, preset, busy })),
			);
		const value = proposal(raw, randomUUID());
		if (
			!value ||
			this.pending.size >= maxChildren ||
			(value.action !== "existing" && value.action !== "launch" && !this.children.has(value.child))
		)
			return "Denied: invalid request, unknown child or too many pending proposals.";
		return new Promise((resolve) => {
			const timer = setTimeout(() => finish("Expired. Do not retry automatically."), 90_000);
			timer.unref();
			const finish = (message: string) => {
				clearTimeout(timer);
				this.pending.delete(value.id);
				resolve(message);
			};
			this.pending.set(value.id, { expires: Date.now() + 90_000, value, finish });
		});
	}
	close() {
		this.active = false;
		this.generation++;
		clearTimeout(this.deadline);
		for (const p of this.pending.values()) p.finish("Revoked.");
		this.closeTool?.();
		this.closeTool = undefined;
	}
	async decide(
		ctx: Ctx<PiRoamPrincipal>,
		workspace: WorkspaceId,
		folder: string,
		id: string,
		allow: boolean,
		target?: Preset,
		existing?: (session: string, text: string) => Promise<string>,
		placement?: PiPlacement,
	) {
		const p = this.pending.get(id);
		if (!p || !this.active) throw new Error("Proposal expired or already answered.");
		this.pending.delete(id); // claim once before any await
		if (!allow) {
			p.finish("Denied by user.");
			return;
		}
		const q = p.value;
		const generation = this.generation;
		const check = () => {
			if (!this.active || this.generation !== generation || Date.now() >= p.expires)
				throw new Error("Delegation revoked or expired. Inspect Fleet and created threads before retrying.");
		};
		try {
			if (placement && q.action !== "launch") throw new Error("Placement requires a new Pi child.");
			if (q.action === "existing") {
				if (!existing) throw new Error("Review the destination first.");
				p.finish(await existing(q.child, q.text));
				return;
			}
			if (q.action === "launch") {
				if (!target) throw new Error("Review the resolved preset first.");
				if (this.launches + this.children.size >= maxChildren) throw new Error("Child limit reached.");
				this.launches++;
				let created: Job | undefined;
				try {
					await launch(
						ctx,
						workspace,
						q.name,
						q.preset,
						q.text,
						folder,
						(child) => {
							const handle = randomUUID();
							created = { child, handle, name: q.name, preset: q.preset, busy: true };
							this.launches--;
							this.children.set(handle, created);
							if (child.kind === "acp")
								p.finish(JSON.stringify({ handle, status: "created; check status before sending again" }));
						},
						target,
						undefined,
						placement,
						check,
					);
					if (created?.child.kind === "pi")
						p.finish(JSON.stringify({ handle: created.handle, status: "submitted" }));
				} finally {
					if (!created) this.launches--;
					else created.busy = false;
				}
				return;
			}
			const job = this.children.get(q.child);
			if (!job) throw new Error("Unknown child.");
			if (q.action === "read") {
				const result = await readChild(ctx, job.child);
				p.finish(JSON.stringify(result));
				return;
			}
			if (q.action === "stop") {
				await stopChild(ctx, job.child);
				p.finish("Stop requested.");
				return;
			}
			if (job.busy) throw new Error("Child already busy.");
			job.busy = true;
			try {
				await sendChild(ctx, job.child, q.text);
				p.finish("Sent.");
			} finally {
				job.busy = false;
			}
		} catch (error) {
			p.finish("Action failed or unconfirmed. Check status; do not retry automatically.");
			throw error;
		}
	}
}
