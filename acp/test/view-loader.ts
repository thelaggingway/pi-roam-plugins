// Test-only TSX/CSS loader for server rendering without a browser or private Pi dependencies.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { API } from "typescript/sync";

const CSS_MODULE =
	"export default new Proxy({}, { get: (_t, name) => (typeof name === 'string' ? name : undefined) });";

let transpile: (source: string, fileName: string) => string;
registerHooks({
	load(url, context, next) {
		if (!url.startsWith("file:")) return next(url, context);
		if (url.endsWith(".module.css")) return { format: "module", source: CSS_MODULE, shortCircuit: true };
		if (!url.endsWith(".tsx")) return next(url, context);
		const path = fileURLToPath(url);
		return {
			format: "module",
			source: transpile(readFileSync(path, "utf8"), path),
			shortCircuit: true,
		};
	},
});

const api = new API({});
transpile = (source, fileName) => {
	const out = api.transpileModule(source, {
		fileName,
		compilerOptions: { jsx: 4, module: 99, target: 99, verbatimModuleSyntax: false },
	});
	if (out.diagnostics && out.diagnostics.length > 0) {
		throw new Error(`transpile failed: ${JSON.stringify(out.diagnostics.slice(0, 2))}`);
	}
	return out.outputText;
};
