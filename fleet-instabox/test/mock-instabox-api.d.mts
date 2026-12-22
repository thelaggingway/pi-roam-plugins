export type MockApiCounters = {
	provisionCount: number;
	getCount: number;
	listCount: number;
	resumeCount: number;
	startCount: number;
	suspendCount: number;
	deleteCount: number;
	deleteOpsPolled: number;
	operationPolls: number;
	sshTokenCalls: number;
	connectionInfoCalls: number;
	leasePutCalls: number;
	leaseDeleteCalls: number;
	unauthorized401Count: number;
	lastDeleteConfirmHeader: string;
	lastDeleteIdempotencyKey: string;
	lastApiKeySeen: string;
	lastBearerSeen: string;
	lastProvisionBody: Record<string, unknown> | null;
	lastSshTokenBody: Record<string, unknown> | null;
};

export type MockMachineRecord = {
	id: string;
	name: string;
	state: "running" | "suspended" | "stopped" | "provisioning" | "quarantined" | "unknown";
	templateId: string;
	snapshotId?: string;
	autoSuspendAfterSeconds: number;
	sshHost: string;
	sshPort: number;
	deleted: boolean;
};

export type MockInstaboxApi = {
	readonly baseUrl: string;
	readonly port: number;
	readonly counters: MockApiCounters;
	readonly machines: Map<string, MockMachineRecord>;
	readonly activeLeases: Map<string, Set<string>>;
	seedMachine(machine: Partial<MockMachineRecord>): MockMachineRecord;
	setResumeDelayMs(ms: number): void;
	setInitialProvisionState(state: "running" | "suspended" | "stopped"): void;
	setExpectedBearerToken(token: string): void;
	setRejectBearerOnce(token: string): void;
	setForceBackgroundActive(val: boolean | undefined): void;
	setOmitHostTrust(val: boolean): void;
	close(): Promise<void>;
};

export function startMockInstaboxApi(options?: {
	readonly port?: number;
	readonly expectedApiKey?: string;
	readonly expectedBearerToken?: string;
	readonly rejectBearerOnce?: string;
	readonly resumeDelayMs?: number;
	readonly initialProvisionState?: "running" | "suspended" | "stopped";
	readonly forceBackgroundActive?: boolean;
	readonly omitHostTrust?: boolean;
}): Promise<MockInstaboxApi>;
