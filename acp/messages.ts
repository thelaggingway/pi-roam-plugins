// User-facing texts for the ACP plugin (`acp`), in English and German.

import { acpPlugin } from "./plugin.ts";

export const messages = acpPlugin.messages({
	en: {
		providerTitle: "ACP Provider",
		providerView: "Provider",
		sessionTitle: "ACP Session",
		sessionView: "Session",
		railSection: "ACP Sessions",
		cmdNewSession: "ACP: New ACP session",
		tickRead: "Read",
		tickConfigure: "Configure",
		tickStop: "Stop",
		tickOperate: "Operate",
		errOwnerOnly:
			"Only the owner who created this personal Antigravity provider may use or configure it (single-owner TOS policy).",
		errProfileOverlap: "Another ACP provider on this machine already uses this or an overlapping profile directory.",
		errRemoteUnsupported:
			"Remote machine targets are not yet supported on Pi Roam 1.10.0 because MachineHost does not expose remote openProcess. Use This device.",
		errProviderNotFound: "The selected ACP provider does not exist or is not accessible here.",
		errInvalidFolder: "The session folder is invalid or outside your accessible folders on this machine.",
		errCustomBinaryRequired: "A binary path is required for custom ACP providers.",
		errNotRunning: "No active permission or elicitation request matches this request ID.",
		errForkUnsupported: "This ACP agent does not advertise session/fork support.",
		errBusy: "This ACP session is already running a turn. Wait for it to finish or cancel it first.",
		errAuthFailed: "ACP authentication failed.",
		tosNoticeTitle: "Single-owner personal login",
		tosNoticeBody:
			"Google Antigravity personal OAuth logins are restricted strictly to the person who created this provider. Other people and their Pi sessions are refused.",
	},
	de: {
		providerTitle: "ACP-Anbieter",
		providerView: "Anbieter",
		sessionTitle: "ACP-Sitzung",
		sessionView: "Sitzung",
		railSection: "ACP-Sitzungen",
		cmdNewSession: "ACP: Neue ACP-Sitzung",
		tickRead: "Lesen",
		tickConfigure: "Konfigurieren",
		tickStop: "Stoppen",
		tickOperate: "Steuern",
		errOwnerOnly:
			"Nur die Person, die diesen persönlichen Antigravity-Anbieter erstellt hat, darf ihn verwenden oder konfigurieren.",
		errProfileOverlap:
			"Ein anderer ACP-Anbieter auf diesem Gerät verwendet bereits dasselbe oder ein überlappendes Profilverzeichnis.",
		errRemoteUnsupported:
			"Entfernte Geräte werden in Pi Roam 1.10.0 noch nicht unterstützt, da MachineHost kein entferntes openProcess bereitstellt.",
		errProviderNotFound: "Der gewählte ACP-Anbieter existiert nicht oder ist hier nicht zugänglich.",
		errInvalidFolder: "Der Sitzungsordner ist ungültig oder außerhalb Ihrer zugänglichen Ordner.",
		errCustomBinaryRequired: "Für benutzerdefinierte ACP-Anbieter ist ein Binärpfad erforderlich.",
		errNotRunning: "Keine aktive Berechtigungs- oder Rückfrage-Anforderung entspricht dieser ID.",
		errForkUnsupported: "Dieser ACP-Agent unterstützt session/fork nicht.",
		errBusy: "Diese ACP-Sitzung führt bereits einen Schritt aus. Warten Sie oder brechen Sie zuerst ab.",
		errAuthFailed: "ACP-Authentifizierung fehlgeschlagen.",
		tosNoticeTitle: "Persönliche Einzelbesitzer-Anmeldung",
		tosNoticeBody:
			"Persönliche Google-Antigravity-OAuth-Anmeldungen sind strikt auf die Person beschränkt, die diesen Anbieter erstellt hat.",
	},
});
