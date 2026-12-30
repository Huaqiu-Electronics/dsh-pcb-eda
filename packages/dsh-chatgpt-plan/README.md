# @huaqiu/dsh-chatgpt-plan

Experimental, opt-in DSH Web plugin that surfaces the host-owned ChatGPT plan
capability of the experimental DSH build:

- **Settings → ChatGPT** (`settings.section` + keyed `settings.section.icon`):
  **Continue with ChatGPT**, saved accounts and active-account selection,
  grant state, one-time billing explanation, reauthorization, usage-limit
  state, **Manage usage**, refresh models, and sign out.
- **Composer billing-path indicator** (`conversation.input.dock`): renders only
  while the current session's selected model provider is
  `openai-chatgpt-plan`, showing the active account or an explicit unavailable
  state.

This package is **not** a release feature. It is mounted only by the
`exp/chatgpt-plan-pi-ai` experiment composition; it owns no OAuth flow,
credentials, model catalog, or inference. No catalog entry is added and the
public release pin is untouched.

## Architecture

- **Node half** (`src/index.ts`, `src/routes.ts`, `src/capability.ts`) mounts
  same-origin routes on `ctx.webServer` under `/api/v1/chatgpt-plan`:
  `GET /status` plus `POST` routes for sign-in start/cancel/callback, account
  select/sign-out, model refresh, and one-time explanation acknowledgement.
  It resolves the experimental Harness `ctx.chatgptPlan` service structurally
  at request time, validates it, and rebuilds every response field by field
  from the safe status projection. On an unmodified Harness (no
  `chatgptPlan` service) `GET /status` answers
  `{ ok: true, capability: 'missing' }` and the browser hides/explains the
  feature instead of crashing or falling back to another billing route.
- **Route security**: loopback `Host` only, same-origin `Origin` /
  `Sec-Fetch-Site` checks when the browser sends them, no CORS headers and no
  preflight grant, JSON content type plus the custom `x-dsh-chatgpt-plan`
  header on every mutation, bounded body size, and `Cache-Control: no-store`.
  Tokens, authorization URLs, codes, and callback secrets never cross these
  routes.
- **Browser half** (`src/client/`) registers the locale dictionaries, the
  settings section and its glyph, and the composer dock entry. The billing
  indicator reads the shared per-session model-selection store
  (`ctx.modelDirectories.directoryFor(sessionId).store`) when the client
  provides it and stays hidden otherwise. It never imports credentials, a
  pi-ai dependency, or Harness host modules.

## Contract mirrored from the Harness

`src/types.ts` mirrors the narrow host capability (`getStatus`, `startSignIn`,
`cancelSignIn`, `submitCallbackUrl`, `selectAccount`, `refreshModels`,
`acknowledgeExplanation`, `signOut`) and the safe `ChatgptPlanStatus`
projection (`available`, `state`, `selectedRegistrationId`, `selected`,
`accounts`, `pending`, `explanationShown`, `catalogError`, `usageUrl`,
`settingsUrl`, `provider`). The provider id is `openai-chatgpt-plan` and the
route label is `ChatGPT plan`.

## Local experiment use

The plugin is linked into the `hardware-engineering` bundle and the standalone
dev launcher of the experiment branch:

```sh
# isolated home and port; uses the sibling experimental Harness checkout
DSH_HOME="$HOME/.dsh-workbench-siwc" DSH_PORT=3082 pnpm dev:workbench --no-open
```

See the experiment handoff report for branch commits, verification evidence,
and removal steps. Never point the experiment at a production profile.

## Checks

```sh
pnpm --filter @huaqiu/dsh-chatgpt-plan typecheck
pnpm --filter @huaqiu/dsh-chatgpt-plan test
pnpm --filter @huaqiu/dsh-chatgpt-plan build
```
