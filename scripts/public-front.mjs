// Reverse proxy between instabox's port forwarder and Pi Roam, for the published port 8800. The forwarder sends
// `Host: 127.0.0.1:<port>` with X-Forwarded-* headers, which Pi refuses; Pi wants the public name it was told to answer
// on. The port is public (`instabox port publish <machine> 8800 --public`) and stays so: Pi's own sign-in decides who
// gets in. PUBLIC_HOST, LISTEN and TARGET come from the systemd user unit `pi-roam-front`.
import http from "node:http";
import net from "node:net";

const [host, listen, target] = [process.env.PUBLIC_HOST, Number(process.env.LISTEN), Number(process.env.TARGET)];
/** How long a request waits for Pi while it restarts, instead of failing at once. */
const RESTART_MS = 20_000;
const AGAIN_MS = 250;
/** Quiet sockets say so to the network this often, so nothing on the way takes them for dead. */
const ALIVE_MS = 20_000;

const headersOf = (raw) => {
	const kept = ["Host", host];
	for (let at = 0; at < raw.length; at += 2)
		if (!/^(host|forwarded|x-forwarded-.*)$/i.test(raw[at])) kept.push(raw[at], raw[at + 1]);
	return kept;
};

/** A connection to Pi; while nothing listens there, tried again until `RESTART_MS`. Nothing was sent yet, so it is safe. */
function connected(gone, until = Date.now() + RESTART_MS) {
	return new Promise((resolve, reject) => {
		const socket = net.connect(target, "127.0.0.1");
		socket.once("connect", () => {
			socket.removeAllListeners("error");
			socket.setNoDelay(true).setKeepAlive(true, ALIVE_MS);
			resolve(socket);
		});
		socket.once("error", (error) => {
			if (error.code !== "ECONNREFUSED" || gone() || Date.now() > until) return reject(error);
			setTimeout(() => connected(gone, until).then(resolve, reject), AGAIN_MS);
		});
	});
}

const DOWN = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Pi Roam</title>
<body style="font:16px system-ui;display:grid;place-items:center;height:90vh;margin:0">Pi Roam is starting. This page tries again by itself.`;

const server = http.createServer(async (request, response) => {
	const fail = () => {
		if (response.headersSent) return response.destroy();
		response.writeHead(503, {
			"content-type": "text/html; charset=utf-8",
			"cache-control": "no-store",
			"retry-after": "3",
		});
		response.end(DOWN);
	};
	request.on("error", () => {});
	response.on("error", () => {});
	let socket;
	try {
		socket = await connected(() => response.destroyed);
	} catch {
		return fail();
	}
	if (response.destroyed) return socket.destroy();
	// A connection of its own each time: one kept from before may have been closed by Pi meanwhile.
	const up = http.request(
		{
			createConnection: () => socket,
			method: request.method,
			path: request.url,
			headers: headersOf(request.rawHeaders),
			setHost: false,
		},
		(answer) => {
			response.writeHead(answer.statusCode, answer.statusMessage, answer.rawHeaders);
			response.flushHeaders();
			answer.on("error", () => response.destroy());
			answer.pipe(response);
		},
	);
	up.on("error", fail);
	response.on("close", () => up.destroy());
	request.pipe(up);
});

server.on("upgrade", async (request, socket, head) => {
	socket.on("error", () => socket.destroy());
	socket.setNoDelay(true).setKeepAlive(true, ALIVE_MS);
	let up;
	try {
		up = await connected(() => socket.destroyed);
	} catch {
		return socket.destroyed ? undefined : socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
	}
	if (socket.destroyed) return up.destroy();
	const raw = headersOf(request.rawHeaders);
	let text = `${request.method} ${request.url} HTTP/1.1\r\n`;
	for (let at = 0; at < raw.length; at += 2) text += `${raw[at]}: ${raw[at + 1]}\r\n`;
	up.write(`${text}\r\n`);
	up.write(head);
	const end = () => {
		up.destroy();
		socket.destroy();
	};
	up.on("error", end).on("close", end);
	socket.on("close", end);
	up.pipe(socket).pipe(up);
});

server.on("clientError", (_error, socket) => socket.destroy());
// The forwarder reuses connections: one closed here after Node's 5 idle seconds would drop its next request.
server.keepAliveTimeout = 600_000;
server.headersTimeout = 610_000;
// Pi says how long a request may take, not this.
server.requestTimeout = 0;
server.listen(listen, "127.0.0.1");
