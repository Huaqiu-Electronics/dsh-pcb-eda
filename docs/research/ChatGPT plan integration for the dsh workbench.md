# ChatGPT plan integration for the dsh workbench

Prepared by Claude, December 30, 2026

## Summary

**The fork’s current pi-ai (1.3.0) has the sign-in but isn’t enough for agent use.** It needs 1.4.0 or later, which is a small change to the fork. After that, the login can be a dsh plugin.

**Recommendation:** leave this out of next week’s release and ship it in a follow-up, since the upgrade changes the model layer for every pi-ai provider.

## Does 1.3.0 support it?

There are two ChatGPT routes in [pi’s docs](https://docs.earendil.com/pi/latest/subscriptions#chatgpt-plan):

| Route | On the current fork |
| --- | --- |
| `openai` (official Sign in with ChatGPT) | Sign-in code is in pi-ai, but dsh hides it. Tools are sent in a format OpenAI says this route doesn’t accept |
| `openai-codex` (Codex backend) | dsh already registers the sign-in, but nothing in the UI starts it |

Use `openai`. It’s the route OpenAI documents for third-party apps. The Codex route reuses Codex’s sign-in client and would identify the product as “pi”.

OpenAI requires tools to be supplied through `additional_tools` input items or grouped in namespaces ([preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)). Requests captured through dsh’s own adapter with a fake credential show that 1.3.0 sends plain top-level tools and 1.4.0 sends `additional_tools`.

## The upgrade

This was tried on a scratch copy; nothing was pushed.

1. Pin `@earendil-works/pi-ai` to `1.4.0` in `packages/llm/llm-pi-ai` and `packages/experimental/subagent-oar`.
2. Port the fork’s pi-ai patch. All its changes apply with shifted line positions; regenerate it as a 1.4.0 patch.
3. Update `pnpm-workspace.yaml` (patch entry, pi-ai and pi-telemetry version exclusions) and the lockfile.
4. Fix two tests. One expects the old tool format, and one uses `gpt-5.5`, which 1.4.0 removes from `openai-codex` (along with `gpt-5.3-codex-spark`).

The adapter type check is clean and 447 of 449 adapter tests pass. Don’t jump to 1.11.0 yet: it gave 9 type errors and 8 failing tests.

## The plugin and login entry point

Put it in **Settings → ChatGPT** (the `settings.section` slot, as `dsh-huaqiu-about` does), with “Sign in with ChatGPT”, account status and sign-out.

- **Host side:** call pi-ai’s `openai` login with a saved per-install UUID and the product name. Store the result as the `llm-pi-ai/openai` credential, and add an `openai` provider with no API key to the settings.
- **Web routes:** start, status, paste the redirect URL, cancel and sign out, served the way `dsh-auth` does it.
- **Dependency:** the plugin needs the same pi-ai version as the harness, because they share the stored credential format.

dsh’s adapter already picks up a stored credential, so request handling needs no dsh source changes. The plugin hasn’t been built, and writing that credential from a plugin hasn’t been tested.

## Boundaries to settle first

- **Eligibility:** OpenAI’s self-serve flow is for open-source, locally run apps. A paid or remotely hosted app has to complete an interest form ([overview](https://developers.openai.com/siwc/token-sharing-open-source)).
- **Region:** OpenAI’s API is only available in [listed countries](https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries), and [mainland China and Hong Kong](https://scmp.com/tech/policy/article/3267971/tech-war-openai-further-block-access-mainland-china-hong-kong-based-developers) aren’t supported. Hide or explain the feature for those users.
- **Plans:** OpenAI’s [quickstart](https://developers.openai.com/siwc/quickstart.md) names Plus and Pro; pi’s docs also list Go and Business. Test what users have.
- **Local browser:** the callback goes to port 1455 on the same machine. Remote users must paste the URL, and the Codex CLI can occupy the port.
- **Features:** no `temperature`, output token cap, image generation or file search on this route.
- **Existing keys:** signing in would replace a stored OpenAI API key, so warn the user first.
- **Models:** filter the picker to what the signed-in account can use.

## Before shipping

Test with a real ChatGPT account. No live OpenAI call has been made so far.

- [ ] Sign-in
- [ ] A multi-tool turn
- [ ] Token refresh
- [ ] Sign-out
