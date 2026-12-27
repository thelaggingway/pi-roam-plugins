export type SmartConfig = {
	titles: boolean;
	acp?: boolean;
	engine?: string;
	model?: { provider: string; model: string };
	labels: boolean;
	threshold: number;
	limit: number;
	rules: { name: string; description: string; enabled: boolean }[];
};

const original: [string, string][] = [
	// Activity
	["Development", "Implementing or extending functionality, not just discussing it."],
	["Debugging", "Diagnosing unexpected behaviour, reproducing errors or fixing bugs."],
	["Research", "Investigating a topic or gathering evidence to understand it."],
	["Planning", "Working out architecture, milestones or implementation steps."],
	["Review", "Evaluating existing code, work or proposals and giving feedback."],
	["Refactoring", "Restructuring an implementation without changing its intended behaviour."],
	["Design", "Shaping an interface, visual language or user experience."],
	["Documentation", "Writing or updating guides, specifications or reference material."],
	["Operations", "Deploying, administering or maintaining running systems."],
	["Brainstorming", "Exploring ideas before committing to a specific approach."],
	// Domain
	["Frontend", "Client-side behaviour, components, layouts or styling."],
	["Backend", "Server-side application logic, services or APIs."],
	["Infrastructure", "Servers, virtual machines, hosting, networks or cloud resources."],
	["AI & Models", "AI models, providers, inference, prompts or model routing. Not simply using AI."],
	["Automation", "Scheduled tasks, automated workflows or agent orchestration."],
	["Integrations", "Connecting external services, tools, MCP servers or APIs."],
	["Security", "Authentication, permissions, secrets or protecting systems and data."],
	["Data", "Databases, storage, migrations or processing datasets."],
	["Performance", "Speed, latency, throughput or resource optimisation."],
	["Business", "Pricing, subscriptions, commercial strategy or business operations."],
	// Context
	["Question", "Seeking a direct factual answer, not requesting an implementation."],
	["Decision", "Choosing a course of action or committing to an option."],
	["Experiment", "Testing a hypothesis, prototype or proof of concept."],
	["Comparison", "Weighing trade-offs between two or more alternatives."],
	["Tutorial", "Learning how something works through step-by-step guidance."],
	["Reference", "Compiling information for later lookup or reuse."],
	["Personal", "Personal matters outside work, such as hobbies or everyday tasks."],
];

const additions: [string, string][] = [
	[
		"Plugin Development",
		"Building, extending, testing or maintaining plugins or extensions using a host platform's APIs.",
	],
	["UX", "Improving usability, interaction behaviour, accessibility, shortcuts or workflow friction."],
	["Developer Tooling", "Building or improving tools for coding, testing, debugging or agent-assisted development."],
	["Release & Deployment", "Publishing or rolling out changes and verifying releases, upgrades or rollbacks."],
	[
		"Knowledge Management",
		"Organizing and synchronizing project knowledge, decisions, documentation or handoffs across systems.",
	],
	[
		"Pi Roam",
		"Work on Pi Roam itself, its sessions, plugins, configuration or deployment. Not just a chat hosted there.",
	],
	[
		"Executor",
		"Work on WyrdWerk Executor apps, skills, gateway, connections or integrations. Not merely executing commands.",
	],
	["Ascend", "Work on the Ascend interface, sidebar, triage, navigation or session management plugin."],
	["Bifrost", "Configuring, operating or integrating the Bifrost model gateway or its providers."],
	["InstaBox", "Creating, configuring, managing or troubleshooting InstaBox cloud development machines."],
];
const library = [...original, ...additions];
export const groups = {
	Activity: [...original.slice(0, 10), additions[3]!, additions[4]!],
	Domain: [...original.slice(10, 20), ...additions.slice(0, 3)],
	Context: original.slice(20),
	"Project / Product": additions.slice(5),
};
export function category(name: string) {
	return Object.entries(groups).find(([, items]) => items.some(([key]) => key === name))?.[0] ?? "Custom";
}
export const defaults: SmartConfig = {
	titles: false,
	labels: false,
	threshold: 0.65,
	limit: 5,
	rules: library.map(([name, description]) => ({ name, description, enabled: true })),
};

// Only migrate the untouched starter preset. Never lower a customized threshold or opt in a disabled rule.
export function upgradeStarter(cfg: SmartConfig): SmartConfig {
	if (
		cfg.rules.length !== original.length ||
		!original.every(([name, description], i) => {
			const rule = cfg.rules[i];
			return rule?.name === name && rule.description === description && rule.enabled;
		})
	)
		return cfg;
	return {
		...cfg,
		threshold: cfg.threshold === 0.85 ? defaults.threshold : cfg.threshold,
		rules: defaults.rules.map((rule) => ({ ...rule })),
	};
}
