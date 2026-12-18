import type { PluginCapabilityCatalog } from "openclaw/plugin-sdk/plugin-entry";
import { buildVoicefinderSpeechProvider } from "./speech-provider.js";

export default {
  speechProviders: [buildVoicefinderSpeechProvider()],
} satisfies PluginCapabilityCatalog;
