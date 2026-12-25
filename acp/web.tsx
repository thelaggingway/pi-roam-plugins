// Web facet for `acp`: registers `thingPage` views & make forms for `AcpProviderKind`
// and `AcpSessionKind`, Coding rail sections & row appearances, `+ New` recommendations, and translations.

import { defineFacet, Pi, Translations } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import {
	command,
	PlugConnectIcon,
	Recommended,
	requestForm,
	SmartToyIcon,
	thingPage,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { ContextProviders } from "../context-hub/contract.web.ts";
import { NewAcpSessionCommand } from "./commands.web.ts";
import { AcpModelSource, AcpSessionSource } from "./context-source.tsx";
import { AcpProviderKind, AcpProviderView, AcpSessionKind, AcpSessionView } from "./contract.ts";
import { AcpApprovalRequest } from "./inbox.ts";
import { AcpApprovalForm } from "./inbox-form.tsx";
import { messages } from "./messages.ts";
import { acpPlugin } from "./plugin.ts";
import {
	AcpProviderMake,
	AcpProviderScreen,
	AcpProviderSettings,
	AcpProviderStatusLine,
	PROVIDER_READ,
} from "./web-provider.tsx";
import { AcpSessionRowLine, AcpSessionRowMark, AcpSessionsRailSection } from "./web-rail.tsx";
import { AcpSessionMake, AcpSessionScreen, SESSION_READ } from "./web-session.tsx";

export default defineFacet((_host, self) => {
	command(self, NewAcpSessionCommand);
	self.contribute(ContextProviders, [
		{
			id: "acp.sessions",
			title: "ACP sessions",
			description: "Reference an accessible ACP session here, in Global or in a project.",
			category: "context",
			surfaces: ["home", "session", "acp"],
			inline: true,
			localQuery: true,
			source: AcpSessionSource,
		},
		{
			id: "acp.models",
			title: "ACP models",
			description: "Reference cached models and thinking levels from authenticated ACP providers.",
			category: "models",
			surfaces: ["home", "session", "acp"],
			explicit: true,
			source: AcpModelSource,
		},
	]);
	thingPage(self, AcpProviderKind, {
		title: messages.message("providerTitle"),
		icon: PlugConnectIcon,
		make: { component: AcpProviderMake },
		status: { component: AcpProviderStatusLine, read: PROVIDER_READ },
		settings: { component: AcpProviderSettings, read: PROVIDER_READ },
		views: [
			{
				id: AcpProviderView,
				title: messages.message("providerView"),
				area: "main",
				component: AcpProviderScreen,
				read: PROVIDER_READ,
			},
		],
	});

	thingPage(self, AcpSessionKind, {
		title: messages.message("sessionTitle"),
		icon: SmartToyIcon,
		make: { component: AcpSessionMake },
		views: [
			{
				id: AcpSessionView,
				title: messages.message("sessionView"),
				area: "main",
				component: AcpSessionScreen,
				read: SESSION_READ,
				keepMounted: true,
			},
		],
	});

	self.contribute(CodingRailSections, [
		{
			slot: "body",
			part: acpPlugin.id("sessions"),
			title: messages.message("railSection"),
			order: 35,
			component: AcpSessionsRailSection,
		},
	]);

	self.contribute(CodingRailRows, [
		{
			kind: AcpSessionKind.name,
			mark: AcpSessionRowMark,
			line: AcpSessionRowLine,
		},
	]);

	self.contribute(Recommended, [
		{ place: Pi, app: CodingApp, kinds: [AcpSessionKind, AcpProviderKind] },
		{ place: Project, kinds: [AcpSessionKind] },
	]);

	// Native Pi Roam Inbox form for pending ACP permission/elicitation prompts (Inbox detail, sheet and card).
	requestForm(self, AcpApprovalRequest, AcpApprovalForm);

	self.contribute(Translations, messages.translations);
});
