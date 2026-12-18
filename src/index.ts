import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { buildVoicefinderSpeechProvider } from "./speech-provider.js";

export default definePluginEntry({
  id: "voicefinder-speech",
  name: "Voicefinder Speech",
  description: "Voicefinder Voyager 1 text-to-speech provider",
  register(api) {
    api.registerSpeechProvider(buildVoicefinderSpeechProvider());
  },
});
