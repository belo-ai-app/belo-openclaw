/**
 * Belo AI plugin entry for OpenClaw.
 *
 * Registers the `belo_deliver` tool, which sends a saved Belo result to the
 * current chat as native attachments through OpenClaw's delivery capability.
 */

import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { registerBeloTools } from "./tool.mjs";

export default definePluginEntry({
  id: "belo-ai",
  name: "Belo AI",
  description:
    "Send Belo charts, tables and apps to chat as a picture with a short link to the page with data, sources and code.",
  register(api) {
    registerBeloTools(api);
  },
});
