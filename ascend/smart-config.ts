export type SmartConfig = {
	titles: boolean;
	acp?: boolean;
	engine?: string;
	labels: boolean;
	threshold: number;
	limit: number;
	rules: { name: string; description: string; enabled: boolean }[];
};

const library: [string, string][] = [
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

export const defaults: SmartConfig = {
	titles: false,
	labels: false,
	threshold: 0.85,
	limit: 5,
	rules: library.map(([name, description]) => ({ name, description, enabled: true })),
};
