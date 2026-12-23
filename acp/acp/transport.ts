// Abstract NDJSON transport for ACP agents + local `child_process.spawn` implementation.
//
// Remote machine seam:
// Pi Roam 1.10.0's `MachineHost` (`@earendil-works/pi-roam/v1/server/environments`) exposes
// `ExecutionEnv`, `fetch`, and `terminals`, but does NOT expose a raw `openProcess` stdio pipe
// handle for remote machines. This module defines the minimal `AcpTransport` interface so a
// future `PiEnvProcessTransport` can plug in without changing `AcpClient` or `AcpSupervisor`.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { redactSecrets } from "./redact.ts";

/** Maximum bytes buffered for a single NDJSON line before dropping and signalling an error. */
export const MAX_LINE_BYTES = 4 * 1024 * 1024;
/** Maximum bytes retained in the rolling stderr tail. */
export const MAX_STDERR_TAIL_BYTES = 16 * 1024;
/** Grace window between SIGTERM and SIGKILL when tearing down a process group. */
const KILL_GRACE_MS = 1500;

export type TransportCloseInfo = {
	readonly code: number | null;
	readonly signal: NodeJS.Signals | null;
	readonly stderrTail: string;
	readonly error?: string;
};

/** Line-oriented transport for JSON-RPC 2.0 NDJSON ACP traffic. */
export interface AcpTransport {
	readonly closed: boolean;
	write(line: string): void;
	onLine(listener: (line: string) => void): () => void;
	onClose(listener: (info: TransportCloseInfo) => void): () => void;
	stderrTail(): string;
	close(): Promise<void>;
}

/** Explicit error thrown when targeting a non-local machine on Pi Roam 1.10.0. */
export class RemoteTransportUnsupportedError extends Error {
	constructor(machine: string) {
		super(
			`Remote machine "${machine}" is not supported on Pi Roam 1.10.0 because MachineHost does not expose remote openProcess. Use This device.`,
		);
		this.name = "RemoteTransportUnsupportedError";
	}
}

export type LocalSpawnOptions = {
	readonly command: string;
	readonly args: readonly string[];
	readonly cwd: string;
	readonly env: Record<string, string>;
	readonly maxLineBytes?: number;
};

/**
 * Local subprocess transport using `child_process.spawn` (`detached: true`, `shell: false`).
 * Teardown terminates the full process group (`-pid`) so nested agent child processes do not leak.
 */
export class LocalSpawnTransport implements AcpTransport {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #lineListeners = new Set<(line: string) => void>();
	readonly #closeListeners = new Set<(info: TransportCloseInfo) => void>();
	readonly #maxLineBytes: number;
	#stdoutBuf: Buffer = Buffer.alloc(0);
	#stderrBuf = "";
	#closed = false;
	#closePromise: Promise<void> | undefined;
	#spawnError: string | undefined;

	constructor(options: LocalSpawnOptions) {
		this.#maxLineBytes = options.maxLineBytes ?? MAX_LINE_BYTES;
		this.#child = spawn(options.command, [...options.args], {
			cwd: options.cwd,
			env: options.env,
			detached: true,
			shell: false,
			stdio: ["pipe", "pipe", "pipe"],
		});

		this.#child.stdout.on("data", (chunk: Buffer) => this.#handleStdout(chunk));
		this.#child.stderr.on("data", (chunk: Buffer) => this.#handleStderr(chunk));
		this.#child.stdin.on("error", () => {
			// Broken pipe on shutdown is handled via child close.
		});
		this.#child.on("error", (err: Error) => {
			this.#spawnError = err.message;
			this.#emitClose(null, null, err.message);
		});
		this.#child.on("close", (code, signal) => {
			this.#emitClose(code, signal, this.#spawnError);
		});
	}

	get closed(): boolean {
		return this.#closed;
	}

	get pid(): number | undefined {
		return this.#child.pid;
	}

	write(line: string): void {
		if (this.#closed || this.#child.stdin.destroyed) {
			throw new Error("ACP transport is closed");
		}
		const payload = line.endsWith("\n") ? line : `${line}\n`;
		this.#child.stdin.write(payload, "utf8");
	}

	onLine(listener: (line: string) => void): () => void {
		this.#lineListeners.add(listener);
		return () => {
			this.#lineListeners.delete(listener);
		};
	}

	onClose(listener: (info: TransportCloseInfo) => void): () => void {
		this.#closeListeners.add(listener);
		return () => {
			this.#closeListeners.delete(listener);
		};
	}

	stderrTail(): string {
		return redactSecrets(this.#stderrBuf);
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		if (this.#closePromise !== undefined) return this.#closePromise;

		this.#closePromise = new Promise<void>((resolve) => {
			const done = () => {
				clearTimeout(forceTimer);
				resolve();
			};
			this.onClose(done);

			try {
				if (!this.#child.stdin.destroyed) this.#child.stdin.end();
			} catch {
				// Ignore stdin close errors.
			}

			const pid = this.#child.pid;
			this.#signalGroup(pid, "SIGTERM");

			const forceTimer = setTimeout(() => {
				if (!this.#closed) {
					this.#signalGroup(pid, "SIGKILL");
				}
				// Ensure close() never hangs even if the OS delays exit reporting.
				setTimeout(resolve, 250).unref();
			}, KILL_GRACE_MS);
			forceTimer.unref();
		});
		return this.#closePromise;
	}

	#signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
		if (pid === undefined || pid <= 0) return;
		try {
			process.kill(-pid, signal);
		} catch {
			try {
				this.#child.kill(signal);
			} catch {
				// Process already exited.
			}
		}
	}

	#handleStdout(chunk: Buffer): void {
		if (this.#closed || this.#spawnError !== undefined) return;
		this.#stdoutBuf = this.#stdoutBuf.length === 0 ? chunk : Buffer.concat([this.#stdoutBuf, chunk]);

		let newlineIdx = this.#stdoutBuf.indexOf(0x0a);
		while (newlineIdx !== -1) {
			const rawLine = this.#stdoutBuf.subarray(0, newlineIdx);
			this.#stdoutBuf = this.#stdoutBuf.subarray(newlineIdx + 1);
			// Enforce max line byte limit BEFORE decoding or dispatching to JSON-RPC handlers.
			if (rawLine.length > this.#maxLineBytes) {
				const err = `ACP stdout line exceeded limit (${this.#maxLineBytes} bytes)`;
				this.#stdoutBuf = Buffer.alloc(0);
				this.#spawnError = err;
				void this.close();
				return;
			}
			const line = rawLine.toString("utf8").replace(/\r$/, "");
			if (line.length > 0) {
				for (const listener of this.#lineListeners) {
					listener(line);
				}
			}
			newlineIdx = this.#stdoutBuf.indexOf(0x0a);
		}

		if (this.#stdoutBuf.length > this.#maxLineBytes) {
			const err = `ACP stdout line exceeded limit (${this.#maxLineBytes} bytes)`;
			this.#stdoutBuf = Buffer.alloc(0);
			this.#spawnError = err;
			void this.close();
		}
	}

	#handleStderr(chunk: Buffer): void {
		const text = chunk.toString("utf8");
		this.#stderrBuf += text;
		if (this.#stderrBuf.length > MAX_STDERR_TAIL_BYTES) {
			this.#stderrBuf = this.#stderrBuf.slice(this.#stderrBuf.length - MAX_STDERR_TAIL_BYTES);
		}
	}

	#emitClose(code: number | null, signal: NodeJS.Signals | null, error?: string): void {
		if (this.#closed) return;
		this.#closed = true;
		const info: TransportCloseInfo = {
			code,
			signal,
			stderrTail: redactSecrets(this.#stderrBuf.trim()),
			...(error !== undefined ? { error: redactSecrets(error) } : {}),
		};
		for (const listener of [...this.#closeListeners]) {
			listener(info);
		}
		this.#lineListeners.clear();
		this.#closeListeners.clear();
	}
}
