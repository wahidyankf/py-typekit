---
description: Indexes the repository-owned OpenCode plugins
when_to_use: Use when locating OpenCode native policy or adapter generation hooks for this checkout
---

# OpenCode Plugins

[`agent-policy.ts`](agent-policy.ts) handles native tool preflight for this physical checkout. It uses the
[shared client](../../scripts/agent-policy-client.ts) and [repository endpoint](../../scripts/agent-policy-hook.sh).
Protected-path data lives in [repository agent policy](../../.agents/agent-policy.json).

[`generate-adapters.ts`](generate-adapters.ts) runs [the generation script](../../scripts/generate-local-adapters.sh)
when OpenCode loads this project and when it creates a session. A fixture proves what it runs; no live session has
proven that OpenCode loads it.

Serena registration is deferred in OpenCode. The global adapter routes ordinary operations to other repositories.
