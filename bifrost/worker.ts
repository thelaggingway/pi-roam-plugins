// Bifrost Gateway worker facet: routes requests through pi-ai's OpenAI/Anthropic/Google/Mistral stream APIs.

import { type Api, defineFacet, PluginError, type Provider } from "@earendil-works/pi-roam/v1";
import { COMPATIBLE_APIS, type CompatibleApi } from "@earendil-works/pi-roam/v1/providers";
import {
	anthropicMessagesApi,
	googleGenerativeAIApi,
	mistralConversationsApi,
	openAICompletionsApi,
	openAIResponsesApi,
	type ProviderStreams,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { BIFROST_PROVIDER, BIFROST_PROVIDER_NAME, BifrostKind } from "./contract.ts";
import { bifrostPlugin } from "./plugin.ts";

const FACTORIES: Record<CompatibleApi, () => ProviderStreams> = {
	"openai-completions": openAICompletionsApi,
	"openai-responses": openAIResponsesApi,
	"anthropic-messages": anthropicMessagesApi,
	"google-generative-ai": googleGenerativeAIApi,
	"mistral-conversations": mistralConversationsApi,
};

function isSupportedApi(api: Api): api is CompatibleApi {
	return (COMPATIBLE_APIS as readonly string[]).includes(api);
}

class BifrostStreams {
	readonly #made = new Map<CompatibleApi, ProviderStreams>();

	of(api: Api): ProviderStreams {
		if (!isSupportedApi(api)) {
			throw new PluginError(bifrostPlugin.id("unsupported-api"), `bifrost: unsupported model API ${api}`);
		}
		let made = this.#made.get(api);
		if (made === undefined) {
			made = FACTORIES[api]();
			this.#made.set(api, made);
		}
		return made;
	}
}

function bifrostProvider(streams: BifrostStreams): Provider {
	return {
		id: BIFROST_PROVIDER,
		name: BIFROST_PROVIDER_NAME,
		auth: { apiKey: { name: "Bifrost API key", resolve: async () => undefined } },
		chatApis: COMPATIBLE_APIS,
		getModels: () => [],
		stream: (model, context, options) => streams.of(model.api).stream(model, context, options),
		streamSimple: (model, context, options) => streams.of(model.api).streamSimple(model, context, options),
	};
}

export default defineFacet((_host, self) => {
	const streams = new BifrostStreams();
	thingHarness(self, BifrostKind);
	self.contribute(ModelProviderCode, [{ kind: BifrostKind.name, load: async () => bifrostProvider(streams) }]);
});
