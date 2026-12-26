// Turn-local command transport only. The caller owns review, authorization and revocation.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sessionIdPattern } from "./existing.ts";
import { openProposals } from "./proposal-mcp.server.ts";

const maxText = 12_000;
const unknown = JSON.stringify({ status: "unknown" });

// Use the host Node directly, not a PATH lookup or a shell. No config or HTTP fallback.
const cli = (path: string) => `#!${process.execPath}
"use strict";
const net = require("node:net");
const usage = "Usage: roam threads send <id> --prompt TEXT\\nPropose a follow-up to an existing Pi session. Requires approval.";
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  process.stdout.write(usage + "\\n");
} else {
  const [group, verb, child, flag, text] = args;
  if (args.length !== 5 || group !== "threads" || verb !== "send" || flag !== "--prompt" ||
      !${sessionIdPattern}.test(child) || !text.trim() || text.length > ${maxText}) {
    process.stderr.write(usage + "\\n");
    process.exitCode = 2;
  } else {
    const socket = net.createConnection(${JSON.stringify(path)});
    let done = false;
    let line = "";
    function finish(receipt) {
      if (done) return;
      done = true;
      socket.destroy();
      if (receipt?.status === "accepted" && typeof receipt.requestId === "string" && receipt.requestId.trim()) {
        process.stdout.write(JSON.stringify({status:"accepted", requestId:receipt.requestId}) + "\\n");
      } else {
        process.exitCode = 1;
        const status = receipt?.status === "denied" ? "denied" : "unknown";
        process.stderr.write(JSON.stringify({status}) + "\\n");
      }
    }
    socket.setTimeout(100000, () => finish());
    socket.on("error", () => finish());
    socket.on("close", () => finish());
    socket.on("connect", () => socket.write(JSON.stringify({arguments:{action:"existing", child, text}}) + "\\n"));
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      line += chunk;
      if (Buffer.byteLength(line) > 65536) return finish();
      if (!line.includes("\\n")) return;
      try { finish(JSON.parse(JSON.parse(line).text)); } catch { finish(); }
    });
  }
}
`;

export async function openLocalRoam(
	request: (raw: unknown) => Promise<string>,
): Promise<{ bin: string; close: () => void }> {
	const proposals = await openProposals(async (raw) => {
		// A local process can speak to the socket without going through argv parsing.
		if (!raw || typeof raw !== "object" || Object.keys(raw).length !== 3) return unknown;
		const { action, child, text } = raw as Record<string, unknown>;
		if (
			action !== "existing" ||
			typeof child !== "string" ||
			!sessionIdPattern.test(child) ||
			typeof text !== "string" ||
			!text.trim() ||
			text.length > maxText ||
			text.includes("\0")
		)
			return unknown;
		const result = await request({ action, child, text });
		if (typeof result !== "string" || result.length > 32768) return unknown;
		if (result === "Denied by user." || result.startsWith("Denied:")) return JSON.stringify({ status: "denied" });
		const receipt = JSON.parse(result);
		if (receipt?.status === "denied") return JSON.stringify({ status: "denied" });
		if (receipt?.status !== "accepted" || typeof receipt.requestId !== "string" || !receipt.requestId.trim())
			return unknown;
		return JSON.stringify({ status: "accepted", requestId: receipt.requestId });
	});
	try {
		const path = proposals.server.env.find(({ name }) => name === "ROAM_ACP_PROPOSAL_SOCKET")?.value;
		if (!path) throw new Error("Missing proposal socket");
		const bin = dirname(path);
		writeFileSync(join(bin, "roam"), cli(path), { flag: "wx", mode: 0o700 });
		return { bin, close: proposals.close };
	} catch (error) {
		proposals.close();
		throw error;
	}
}
