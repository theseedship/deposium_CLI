# `--on-ambiguous` — HITL policy for `deposium chat`, `ask` and `validate`

> Revision: 2026-04-27 · Human-In-The-Loop policy for the CLI chat + validate streams

When the Deposium server is unsure how to handle a query (chat) or pauses a
macro for a missing piece / classification correction / rule clarification
(validate), it emits a `chat_prompt` SSE event. In the browser, this renders
as an interactive picker or form. In the CLI, `--on-ambiguous=<mode>`
controls the response policy.

> **Two mode families** — `chat` accepts 4 modes
> (`prompt | fail | dump | pick-first`); `validate` accepts the 3-mode
> subset (`prompt | fail | dump`; `ask` takes the same 4 as `chat`) because the validate macro emits only
> `chat_prompt type='form'`, never `'choice'`, so `pick-first` has no
> semantic meaning there.

## Modes

| Mode         | Behaviour                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `prompt`     | Render an `inquirer` picker; block until the user answers (default in TTY).                                                                                                                |
| `fail`       | Exit with error + correlation ID (default outside TTY).                                                                                                                                    |
| `dump`       | Print the `chat_prompt` payload as JSON to stdout and exit `0`.                                                                                                                            |
| `pick-first` | Prefer the server's `default_choice.value` (the safe declared default); absent one, `options[0]` for `choice` and `skip` for `confirm` — never auto-approves a confirm-before-action gate. |

Phase W.2 will add `resume-file` and `fail-with-token` (stateful modes that
need on-disk persistence and a `deposium resume <token>` subcommand).

## Default behaviour

The CLI inspects `process.stdin.isTTY` when no flag is passed:

- **TTY attached** (interactive terminal) → `prompt`
- **No TTY** (pipe, CI, script, `docker exec -T`) → `fail`

This ensures non-interactive contexts never silently hang waiting for input.

## Examples

**Interactive chat, default picker:**

```bash
deposium chat
# ...
# You: Que disent les documents sur la biodiversité ?
# AI: [server pauses with chat_prompt]
# ? How should I handle this query?
# ❯ 📄 Documents  — Search the local document space
#   🌐 Web Search  — Search the web (Tavily) + synthesize
```

**CI pipeline, fail-fast:**

```bash
deposium chat --on-ambiguous=fail < scripted-questions.txt
# Exits with code 1 on the first ambiguous query and prints the
# correlation ID so the operator can re-run manually.
```

**Inspect `chat_prompt` payloads for debugging:**

```bash
echo "météo à Paris" | deposium chat --on-ambiguous=dump | jq
# Prints the raw chat_prompt JSON, including config.options[] and
# waiting_for. Useful for verifying MCPs emission shape.
```

**Scripted batch with deterministic safe-default selection:**

```bash
deposium chat --on-ambiguous=pick-first < queries.txt
# Agent prefers the server's default_choice.value; absent one it picks
# options[0] for choice gates (currently "rag" for intent_disambiguate)
# and "skip" for confirm gates (never auto-approves an action).
# Guarantees forward progress but may misroute — pair with audit logs.
```

## How resume works

The resume path depends on whether the `chat_prompt` carries a
`correlation_id`:

**Agent-step gates (with `correlation_id`)** — e.g. intent
disambiguation. The CLI POSTs to `/api/cli/agent-resume` on the Deposium app:

```
POST /api/cli/agent-resume
Content-Type: application/json
X-API-Key: dep_...

{
  "correlation_id": "agent_rag_...",
  "response": { "value": "web_search" }
}
```

**Inline chat gates (no `correlation_id`)** — scope, source,
exhaustive-confirm, clarification. These are resumable only by
re-POSTing `/api/cli/chat-stream` with a `chat_prompt_context` field carrying
the original query, the chosen value, and the prompt type. (Declining
the exhaustive-analysis gate additionally sends a top-level
`analysis_effort: "quick"` so the backend runs a quick search instead
of the full analysis.)

Either way, the response is a fresh SSE stream that continues the paused
pipeline. That stream may itself emit another `chat_prompt` (e.g. a
confirmation step after disambiguation) — the CLI loops until the stream
closes with `done`.

> **Note**: the resume goes to the same server as the chat. With
> `DEPOSIUM_EDGE_URL` or `--direct`, the paths are `/api/agent-resume` and
> the chat path of that server. The Edge gateway has no `/api/agent-resume`
> route: agent-step gates cannot be answered through it.

## Resume in `deposium validate`

`validate` uses a different resume protocol from chat: instead of POST
`/api/agent-resume`, the CLI re-calls the validation tool re-call
with the same `run_id`. Two modes:

- **Mode A** (response to `waiting_for=missing_document`) — the CLI
  uploads the file to the API gateway's `/api/v2/files/batch-upload`
  first, then re-calls `tools/call` _without_ a `hitl_response`. The
  server detects `status='paused'`, re-classifies the dossier, and
  resumes the failing thematic.
- **Mode B** (response to `classification_correction` / `rule_clarification`)
  — the CLI re-calls `tools/call` with `hitl_response` carrying the form
  values. The server branches on the field keys, applies the response,
  and advances the paused step.

Both paths reuse `--on-ambiguous` to gate interactivity (`prompt` collects
form input; `fail` exits non-zero; `dump` prints the prompt JSON for
inspection).

## Related

- `src/chat.ts` · `src/client/mcp-client.ts` — CLI implementation of
  `--on-ambiguous` for chat (4 modes) and validate (3 modes).
- `src/utils/validate-hitl-form.ts` — form rendering per `waiting_for`
  discriminant in validate.
- [`docs/commands/validate.md`](../commands/validate.md) — full command
  reference for the validate macro.
