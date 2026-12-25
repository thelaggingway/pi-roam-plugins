import { lstat } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { connector } from "./weknora.ts";

const localDirectory = join(homedir(), ".local/share/weknora-lite");
async function liteAvailable(directory: string, socket: string) {
	try {
		const parent = await lstat(directory);
		const endpoint = await lstat(socket);
		return (
			parent.isDirectory() &&
			endpoint.isSocket() &&
			[parent, endpoint].every((entry) => entry.uid === process.getuid?.() && (entry.mode & 0o077) === 0)
		);
	} catch {
		return false;
	}
}
export async function setupLite(bytes: Uint8Array, directory = localDirectory) {
	const socket = join(directory, "bind.sock");
	if (!(await liteAvailable(directory, socket)) || !/^sk-bf-[!-~]{4,1018}$/.test(new TextDecoder().decode(bytes)))
		throw Error("Cannot activate.");
	const stream = createConnection({ path: socket });
	const timeout = setTimeout(() => stream.destroy(Error("Activation timed out.")), 90000);
	try {
		stream.once("connect", () => {
			stream.write(bytes);
			stream.write("\n");
		});
		let size = 0;
		const chunks = [];
		for await (const chunk of stream) {
			size += chunk.length;
			if (size > 4096) throw Error("Invalid setup response.");
			chunks.push(chunk);
		}
		const { base, key } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		if (typeof key !== "string" || typeof base !== "string" || key.length > 1024) throw Error("Invalid response.");
		connector(18549, base, key);
		return { base: base as string, key: key as string };
	} finally {
		clearTimeout(timeout);
		stream.destroy();
	}
}
