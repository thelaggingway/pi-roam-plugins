// Cross-plugin React context bridge between `ascend` (Home / New Session) and `composer`'s tabbed
// ModelPicker so ACP providers (Antigravity, Mistral Vibe) appear as first-class horizontal tabs when starting
// a new session — while strictly preserving Architecture C (selecting an ACP model launches a genuine
// `acp.session` thing and never touches `pi.providers.model-provider`).

import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type Context, createContext, useContext } from "react";
import type { AcpHarness, AcpModelInfo, AcpProviderId } from "../acp/contract.ts";

export type AcpBridgeProvider = {
	readonly providerId: AcpProviderId;
	readonly name: string;
	readonly harness: AcpHarness;
	readonly ready: boolean;
	readonly statusLabel: string;
	readonly models: readonly AcpModelInfo[];
};

export type AcpLaunchPick = {
	readonly providerId: AcpProviderId;
	readonly providerName: string;
	readonly harness: AcpHarness;
	readonly model: string;
	readonly modelName: string;
	readonly thoughtLevel: string;
	readonly thoughtLevels: readonly string[];
};

export type AcpPickerBridge = {
	readonly nativePicker?: { current: ((choice: ModelChoice) => void) | null };
	readonly inlineOnly?: boolean;
	readonly editingPreset?: boolean;
	readonly providers: readonly AcpBridgeProvider[];
	readonly active: AcpLaunchPick | undefined;
	readonly onPickAcp: (pick: AcpLaunchPick) => void;
	readonly onClearAcp: () => void;
};

const BRIDGE_KEY = Symbol.for("ascend.pi-roam.acp-picker-bridge.v1");

function getBridgeContext(): Context<AcpPickerBridge | undefined> {
	const bag = globalThis as Record<PropertyKey, unknown>;
	let existing = bag[BRIDGE_KEY] as Context<AcpPickerBridge | undefined> | undefined;
	if (existing === undefined) {
		existing = createContext<AcpPickerBridge | undefined>(undefined);
		bag[BRIDGE_KEY] = existing;
	}
	return existing;
}

export const AcpPickerBridgeContext = getBridgeContext();

export function useAcpPickerBridge(): AcpPickerBridge | undefined {
	return useContext(AcpPickerBridgeContext);
}
