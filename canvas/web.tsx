// Canvas as a view of Ascend (`"default": "off"`), with its own bundled native Pi Roam Command (`alt+c`).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, LanIcon } from "@earendil-works/pi-roam/v1/web";
import { AscendViews } from "../ascend/contract.web.ts";
import { Canvas } from "./board.tsx";
import { canvasPlugin } from "./plugin.ts";

const canvasMessages = canvasPlugin.messages({
	en: { cmdOpen: "Canvas: Open Canvas" },
});

const OpenCanvasCommand: Command = {
	id: canvasPlugin.id("open"),
	title: canvasMessages.message("cmdOpen"),
	icon: LanIcon,
	keys: ["alt+c"],
};

export default defineFacet((_host, self) => {
	command(self, OpenCanvasCommand);
	self.contribute(AscendViews, [
		{
			id: "canvas",
			label: "Canvas",
			description: "Every session and its subagents on one board",
			icon: LanIcon,
			key: "KeyC",
			command: OpenCanvasCommand,
			order: 2,
			usesThreads: true,
			component: Canvas,
		},
	]);
	self.contribute(Translations, canvasMessages.translations);
});
