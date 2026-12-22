// The instabox API's operations the app may ask for beyond the typed ones: each a name, a method and a path whose
// `{…}` the caller fills. Nothing else is sent, so the owner's object is no open proxy. The names follow the CLI's.

export const READS = {
	templates: ["templates"],
	org: ["orgs", "{org}"],
	secrets: ["orgs", "{org}", "secrets"],
	identities: ["orgs", "{org}", "identities"],
	keys: ["orgs", "{org}", "keys"],
	members: ["orgs", "{org}", "members"],
	invites: ["orgs", "{org}", "invites"],
	webhooks: ["orgs", "{org}", "webhooks"],
	deliveries: ["orgs", "{org}", "webhooks", "{webhook}", "deliveries"],
	"ci.jobs": ["orgs", "{org}", "github", "jobs"],
	"ci.stats": ["orgs", "{org}", "github", "stats"],
	"ci.installations": ["orgs", "{org}", "github", "installations"],
	grants: ["orgs", "{org}", "oauth", "grants"],
	sessions: ["sessions"],
	vault: ["vault"],
	"gpu.queue": ["gpu-queue"],
	tickets: ["support", "tickets"],
	ticket: ["support", "tickets", "{ticket}"],
	"machine.get": ["machines", "{machine}"],
	"machine.processes": ["machines", "{machine}", "processes"],
	"machine.disk": ["machines", "{machine}", "disk"],
	"machine.history": ["machines", "{machine}", "history"],
	"machine.output": ["machines", "{machine}", "history", "{command}"],
	"machine.secrets": ["machines", "{machine}", "secrets"],
	"machine.identities": ["machines", "{machine}", "identities"],
	"machine.ssh": ["machines", "{machine}", "ssh-tokens"],
	"machine.connection": ["machines", "{machine}", "connection-info"],
	"snapshot.files": ["snapshots", "{snapshot}", "files"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type Read = keyof typeof READS;

/** Reads that run in the machine: asked of a paused one they would resume it. */
export const WAKING: ReadonlySet<Read> = new Set(["machine.processes", "machine.disk"]);

type Change = {
	readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
	readonly path: readonly string[];
	/** Destroys something: the parameter whose value the caller repeats as `confirm`. */
	readonly confirm?: string;
	/** Its answer holds a secret the API shows this once; the owner's page gets it, unredacted. */
	readonly once?: true;
	/** Refused on the machine Pi runs on. */
	readonly ends?: true;
};

const machine = (...rest: readonly string[]) => ["machines", "{machine}", ...rest];
const org = (...rest: readonly string[]) => ["orgs", "{org}", ...rest];

export const CHANGES = {
	"machine.create": { method: "POST", path: ["machines"] },
	"machine.update": { method: "PATCH", path: machine() },
	"machine.fork": { method: "POST", path: machine("fork") },
	"machine.restore": { method: "POST", path: machine("restore"), confirm: "machine", ends: true },
	"machine.exec": { method: "POST", path: machine("exec") },
	"machine.secrets.set": { method: "PATCH", path: machine("secrets") },
	"machine.secrets.push": { method: "POST", path: machine("secrets") },
	"machine.identities.set": { method: "PUT", path: machine("identities") },
	"ssh.create": { method: "POST", path: machine("ssh-tokens"), once: true },
	"ssh.revoke": { method: "DELETE", path: machine("ssh-tokens", "{token}") },
	"ssh.revokeAll": { method: "DELETE", path: machine("ssh-tokens"), confirm: "machine" },
	"port.publish": { method: "POST", path: machine("ports"), once: true },
	"secret.set": { method: "PUT", path: org("secrets", "{name}") },
	"secret.import": { method: "POST", path: org("secrets", "import") },
	"secret.delete": { method: "DELETE", path: org("secrets", "{name}"), confirm: "name" },
	"identity.set": { method: "PUT", path: org("identities", "{name}") },
	"identity.delete": { method: "DELETE", path: org("identities", "{name}"), confirm: "name" },
	"key.create": { method: "POST", path: org("keys"), once: true },
	"key.delete": { method: "DELETE", path: org("keys", "{key}"), confirm: "key" },
	"org.rename": { method: "PATCH", path: org() },
	"org.billing": { method: "PATCH", path: org("billing") },
	"member.role": { method: "PATCH", path: org("members", "{member}") },
	"member.remove": { method: "DELETE", path: org("members", "{member}"), confirm: "member" },
	"invite.create": { method: "POST", path: org("invites") },
	"invite.resend": { method: "POST", path: org("invites", "{invite}", "resend") },
	"invite.revoke": { method: "DELETE", path: org("invites", "{invite}") },
	"webhook.create": { method: "POST", path: org("webhooks"), once: true },
	"webhook.update": { method: "PATCH", path: org("webhooks", "{webhook}") },
	"webhook.rotate": { method: "POST", path: org("webhooks", "{webhook}", "rotate"), once: true, confirm: "webhook" },
	"webhook.test": { method: "POST", path: org("webhooks", "{webhook}", "test") },
	"webhook.delete": { method: "DELETE", path: org("webhooks", "{webhook}"), confirm: "webhook" },
	"delivery.retry": { method: "POST", path: org("webhooks", "{webhook}", "deliveries", "{delivery}", "retry") },
	"grant.revoke": { method: "DELETE", path: org("oauth", "grants", "{grant}"), confirm: "grant" },
	"session.revoke": { method: "DELETE", path: ["sessions", "{session}"], confirm: "session" },
	"vault.delete": { method: "DELETE", path: ["vault", "{name}"], confirm: "name" },
	"gpu.cancel": { method: "DELETE", path: ["gpu-queue", "{entry}"] },
	"ticket.reply": { method: "POST", path: ["support", "tickets", "{ticket}", "messages"] },
	"ticket.close": { method: "POST", path: ["support", "tickets", "{ticket}", "close"] },
	feedback: { method: "POST", path: ["feedback"] },
} as const satisfies Readonly<Record<string, Change>>;

export type ChangeName = keyof typeof CHANGES;
export const changeOf = (name: ChangeName): Change => CHANGES[name];

export const READ_NAMES = Object.keys(READS) as [Read, ...Read[]];
export const CHANGE_NAMES = Object.keys(CHANGES) as [ChangeName, ...ChangeName[]];

/** `path` with its `{…}` filled from `params`; the first one missing where one is. */
export function filled(
	path: readonly string[],
	params: Readonly<Record<string, string>>,
): { readonly path: readonly string[] } | { readonly missing: string } {
	const parts: string[] = [];
	for (const part of path) {
		const name = /^\{(\w+)\}$/.exec(part)?.[1];
		if (name === undefined) {
			parts.push(part);
			continue;
		}
		// Own keys alone: a parameter named like one of Object's would else read as given.
		const value = Object.hasOwn(params, name) ? params[name] : undefined;
		if (value === undefined || value === "") return { missing: name };
		parts.push(value);
	}
	return { path: parts };
}

/** Text fields that carry a credential in some answer of the API. */
const CREDENTIAL = /(token|tokenurl|secret|password|privatekey|csrftoken|command)$/i;

/** `answer` without its credentials: an SSH command and a private port's link hold their token. */
export function redacted(answer: unknown, name: Read | ChangeName): unknown {
	// A command that ran, or a running process, is what was asked for; it is no credential of the API.
	const commands = name === "machine.history" || name === "machine.output" || name === "machine.processes";
	const walk = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(walk);
		if (typeof value !== "object" || value === null) return value;
		return Object.fromEntries(
			Object.entries(value).flatMap(([key, inner]) =>
				typeof inner === "string" && CREDENTIAL.test(key) && !(commands && key === "command")
					? []
					: [[key, walk(inner)]],
			),
		);
	};
	return walk(answer);
}
