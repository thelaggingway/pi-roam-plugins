#!/usr/bin/env node
// Wrapper launching `mock-acp-agent.mjs` in Mistral Vibe (v1) profile.
process.env.MOCK_ACP_PROFILE = "vibe";
await import("./mock-acp-agent.mjs");
