# Changelog

## 3.6.0 — Safer uploads, and actions that run once

### Changed

- `files upload` leaves out the `node_modules` folders it finds. Name one to send it.
- A command that creates, changes or deletes something is sent once. When its answer is lost, the CLI says that the action may be done, instead of sending it again.
- `ask --format json` adds `verification`: whether the server advises to check the answer, and why.
- `ask` and `chat` write the final answer only when their output goes to a file or a pipe.
- `auth status` exits with code 1 when the key is missing, refused, or could not be checked. `auth login` exits with code 1 when a key is already saved and there is no terminal to replace it.
- `http://` addresses in `*.local` need `--insecure`. `http://[::1]` no longer does.

### Fixed

- `files upload` recognizes the files already sent when the server address is written with or without a final `/`, or the ID of a space or folder in capitals. It sent them again, and they were charged again. The lists kept by former versions are still read.
- A broken link, or a file you may not read, no longer stops the whole folder. It is left out and named, and the exit code is 1.
- A file edited or removed between two attempts is not sent.
- The upload stops, instead of waiting without end, when the server says for 15 minutes that it is still storing a file.
- When the disk is full, the upload stops with a clear message and counts what the server stored.
- `files rm` and `files show` refuse an empty ID or `..`. `files rm ""` said that a document was deleted.
- `files status` and `--wait` report a file as missing when the server says nothing about it.
- Ctrl+C and `SIGTERM` stop a command once, with the exit codes 130 and 143, and write nothing on stdout. One Ctrl+C is enough at the question that asks for the key.
- Text from the server is cleaned everywhere before it reaches the terminal: severity of the notes, choices without a label, proposed values, and marks that reorder the text. A link always shows its address.
- `health` and the lists fail with a clear message when the address is not a Deposium server. `health` said that everything was fine.
- `config delete` refuses a key that does not exist.
- `compound` keeps text between angle brackets, such as an e-mail address.
- `validate --json` no longer cuts a long report when the validation fails, and `--on-ambiguous dump` writes only JSON on stdout.
- `benchmark compare` reads the scores again, and exits with code 1 when no model gave one.
- `mcp` turns an HTTP error into a message that the assistant understands.
- Streams whose lines end with CRLF are read.

### Security

- `axios` 1.23.0. The actions of the build and release workflows are pinned to a commit.

## 3.5.1 — French everywhere you look

### Fixed

- In French, a confirmation accepts `oui`, `o`, `non` and `n`. It refused `oui` with a message in English. `y` and `yes` still work.
- `search`, `files`, `space`, `api-keys`, `corpus`, `compound` and `auth` no longer print their progress messages in English when the language is French. The keys below a menu are translated too.

## 3.5.0 — A home that says who you are, and imports from the menu

### Added

- `deposium` opens on a new home: the logo of the app, then the server, the key in use, its rights, the default space and your credits. `DEPOSIUM_NO_ANIMATION=1` keeps the logo still.
- The menu imports files. Walk to a folder or paste its path, read the report, confirm, then follow the progress. `My files` shows whether your last files are indexed.
- Before an upload, a report lists what is ready by format, what will not be sent and what to do about it, the price, the credits left after it and the time to expect.
- Two progress bars, for the upload and for the indexing, with the time left.
- `files formats` lists the accepted formats, and what to do with the others.
- `auth status` and the `API key` page of the menu say what your key can do.
- `api-keys revoke` takes an ID or a name, or shows a list to choose from. It warns you when the key is the one used here. `delete` and `rm` still work.

### Changed

- `api-keys list` shows the rights in plain words, the last use and `●` for the key used here. Revoked and expired keys need `--all`. The JSON output is unchanged.
- `auth login` offers to replace the saved key. The former key is kept until the new one works.
- A file protected by a password, a damaged PDF, or an Office file whose content does not match its extension is no longer sent, so it is not charged. The exit code is then 1.
- A file named on the command line in a format that is not accepted is refused before the upload, with an advice.
- `--help` no longer lists the diagnostic commands (`intelligence`, `evaluate`, `query-history`, `validate`, `temporal-assertion`, `dspy`) nor `upload-batch`. They still work.

### Fixed

- When the server restarts, the CLI says so instead of `fetch failed`. `health` then ends with the exit code 1.

## 3.4.0 — Know when files can be searched, and never pay twice

### Added

- `files upload --wait` ends when the files are indexed and a search finds them. `--wait-timeout` sets the longest wait, 60 minutes by default.
- `files status` gives the state of several files at once. It takes `--wait` too.

### Changed

- After a cut, the CLI asks the server which files it kept. It no longer waits two minutes to guess.
- Each upload has its own name. If the server was still storing a file when the connection dropped, sending it again creates no copy and no second charge. The app at `app.deposium.ai` supports this. An older self-hosted server keeps the former check.
- `files upload --format json` adds `indexing` with `--wait`.

## 3.3.0 — Send whole folders, and continue after a cut

### Added

- `files upload` sends files, folders or patterns, whatever their number. If the connection drops, it waits, checks what the server kept, and continues. If the command stops, run it again: files already sent are not sent twice.
- `--max-cost` stops the upload before it spends more than you allow. When credits run out, the upload stops cleanly and continues later.
- `--dry-run` shows the price before sending, if the server gives it.
- `files rm` deletes several documents at once.

### Changed

- `upload-batch` is now the former name of `files upload`. It is no longer limited to 10 files. For more than 10, a script needs `--yes`.
- Only one upload runs at a time on a computer.
- The gateway `edge.deposium.ai` is shut down. `chat` and `ask` need 3.2.0 or newer with the Deposium app.
- A key you save is no longer allowed to go to that address.

### Fixed

- An upload with refused files said it was completed and exited with code 0. It now exits with code 1 and names each file.
- `--dry-run` accepted files over the size limit without a word.

## 3.2.0 — Chat and ask through the Deposium app

### Changed

- `chat` and `ask` go through the Deposium app, like the other commands. They used a separate gateway, `edge.deposium.ai`.
- Your account now applies to them as in the web chat: your plan must include the CLI, and each message uses credits.
- `DEPOSIUM_EDGE_URL` is optional everywhere. Set it only to use your own Edge gateway. `https://edge.deposium.ai` is ignored: the app replaces it.
- With a self-hosted app and no `DEPOSIUM_EDGE_URL`, chat goes to your app. It must include the `/api/cli/chat-stream` and `/api/cli/agent-resume` routes.

### Fixed

- Answering a question the assistant asks during a chat works. It failed with a 404 error.
- Missing credits and too many simultaneous chats have their own error messages.

## 3.1.0 — Connect an AI assistant with your saved key

### Added

- `deposium mcp` connects an AI assistant (Claude Desktop, Claude Code, Cursor…) to the Deposium MCP server with the key saved by `auth login`. The key does not appear in the configuration of the assistant. In a terminal, it checks the connection and prints the setup.

## 3.0.0 — Graph and corpus commands that read shared spaces

### Fixed

- `graph` and `corpus evaluate` read the spaces shared with you. They showed an empty graph and 0 documents.
- `--format json` prints the data alone for `graph`, `api-keys` and `benchmark` too. A title came first, so `jq` failed. The notes of 2.0.0 wrongly said this was done for every command.
- `corpus freshness` uses the dates the files were added. The server used today's date when it had none, so old files showed an age of 0 hours.

### Changed

- `graph` commands take the name of an entity as well as its ID. An unknown entity is an error.
- `graph khop` becomes `graph neighbors`, 1 hop by default and 3 at most. `graph variable-path` becomes `graph path`. The old names still work.
- `graph search` and `graph components` print readable rows; paths print as one line each.
- `corpus freshness` returns `files`, `oldest_added`, `newest_added`, `median_age_days` and `added_last_30_days`.
- `corpus evaluate` shows the query the server judged the extracts for.
- `corpus monitor` and `benchmark` are hidden from the help. The server does not reach the service that `benchmark` needs.

### Added

- `graph chain` follows causes and effects from an entity.
- `graph rank` lists the most central entities.

### Breaking

- Removed, with a message that names the replacement: `graph analyze`, `graph multihop`, `corpus improve`, `corpus eval-snapshot` and `corpus drift`. The last one returned a fixed score.
- Removed options: `graph search --limit`, `graph components --min-size`, `graph khop --include-properties`, `graph variable-path --min-hops` and `--avoid-cycles`, `corpus evaluate --metric`, `corpus freshness --no-check-sources`, and `--tenant` on these commands.

## 2.0.0 — Correct counts, plain JSON, space names

### Breaking

- `--format json` prints the data alone. It used to print the MCP envelope, with the data as text inside it. Replace `jq '.[0].text | fromjson'` with `jq .`. `deposium call <tool> --raw` and the `ui` commands keep the envelope.
- `corpus stats` returns `total_documents`, `indexed_documents`, `indexed_passages`, `connector_files` and `index_status`. It no longer returns page, entity and relation counts, which did not match the documents of the space.
- `search` returns the fields of `deposium_search`. `--tenant`, `--graph` and `--fuzzy` are removed; `--vector` and `--fts` cannot be combined. `corpus stats --tenant` is removed.
- `--space` needs the UUID or the name of a space you can access. Any other value is now an error instead of an empty result.

### Added

- `deposium ask "<question>"` answers one question with its sources, as text or JSON.
- `deposium call <tool> --args '<json>'` calls any MCP tool from a script.
- Every `--space` option accepts the name of a space. `upload-batch` gains `--space`; `--space-id` still works.
- The SDK exports `toolAnswer`, which takes the data out of a tool result.
- A guide to [use Deposium from an application](guides/integration.md).

### Fixed

- `corpus stats`, `search` and the interactive menu read the spaces shared with you. They showed 0 documents or refused access.
- `corpus stats` counts documents. It counted their extracts too.
- Tables fit the terminal, and `space list` and `files list` show the fields people read.
- A mistyped command suggests the right one instead of "too many arguments".
- `deposium help <command>` works.

### Changed

- `deposium --help` groups the commands by use. `leanrag`, disabled on the server, and `ui` are hidden.
- A partial result prints a warning on stderr.

## 1.10.0 — Commands realigned with the server

The server refused or silently ignored the options replaced below.

### Changed

- `graph analyze <node-id>` takes a node and `--type centrality|community|importance`.
- `leanrag aggregate` builds the clusters of a space (`--min-cluster-size`, `--force-rebuild`); `leanrag analyze` takes no query; `leanrag retrieve` loses `--rerank`.
- `query-history` commands send the fields the server requires. New: `--tool`, `--query-type`, `--period`, `--include-results`. Removed: `--user-id` (always yours), `--engine`, `--offset`, `--output`.
- `mermaid generate` accepts the diagram types of the server. `corpus freshness --sources` becomes `--no-check-sources`.
- `ui` commands lose `--port`; `search-ui` and `embeddings-monitor` take `--space`.
- `evaluate graph --max-nodes` and `evaluate quality --language` are removed; `evaluate quality` requires `--test-cases`.
- `logs` commands are hidden and refused locally: the server reserves them for platform callers.

### Fixed

- `leanrag retrieve` and `mermaid query` send the query, and `corpus eval-snapshot` its interval, under the names the server reads.
- `DEBUG=*` no longer prints the API key.
- `upload-batch` with a wildcard skips links to files outside the named folder.
- The API key check stops after 15 seconds instead of waiting forever.

## 1.9.4 — Fixes

### Changed

- `compound analyze` and the General AI menu no longer ask the server to run code, which requires an API key with the `execute` scope. Add `--code` to `compound analyze` to allow it.
- `api-keys create` and `rotate` print the documented flat JSON (`.id`, `.secret`, also `.key`) instead of the raw server answer. Scripts that read `.data.key` must read `.secret`.

### Fixed

- Show the full secret of a created or rotated API key. The warning never appeared, and table output could cut the secret.
- Say that a key created without `--scopes` is read-only. The server now refuses writes from such keys.
- Restore multiple-choice questions in chat and `validate`, which crashed since the move to Inquirer 14.
- Keep working after the machine or user is renamed: unreadable settings are moved to `*.unreadable.bak` and the CLI asks to log in again. Every command crashed before.
- Exit with code 1 when a prompt cannot be answered, for example without a key in CI, instead of 0.

## 1.9.3 — Security

### Changed

- **The CLI no longer loads a `.env` file from the current directory.** Such a file could silently send your saved API key to another server, or run code through `NODE_OPTIONS`. Export the variables instead, for example with `set -a; source .env; set +a`. Standalone Bun binaries no longer load `.env` or `bunfig.toml` either.
- A saved API key is only sent to the servers it was saved for. When the app or Edge URL changes, the CLI asks once in a terminal and fails in scripts and JSON output. `DEPOSIUM_API_KEY` and local servers are not affected. Keys saved by earlier versions are bound to the current configuration on first use.

### Fixed

- Refuse redirects to another server instead of forwarding the API key and request body.
- Remove terminal control sequences from chat answers, prompts, tables, upload results and error messages. JSON output is unchanged.
- Delete the clear-text `config.json.plaintext.bak` left by the migration to encrypted settings.
- Mask the key in `config get apiKey`, and make `config delete apiKey` delete it.
- Describe credential storage accurately: AES-256-CBC with a machine-derived key, protected by file permissions.

## 1.9.2 — Dependency refresh and reliable local checks

### Changed

- Update runtime dependencies and development tools, including Inquirer 14/core 12, Commander 15, Marked 18/marked-terminal 7.3.1, ESLint 10 and Vitest/coverage 5. Keep TypeScript at 6.0.3 for the supported typescript-eslint cohort and use NodeNext module resolution.
- Keep marked-terminal on 7.3.1: version 8 adds an image-rendering dependency chain affected by the unpatched Zod memory-exhaustion advisory GHSA-mrhx-c7xc-m3w5.
- Require Node.js `^22.22.2 || ^24.15.0 || >=26.0.0` and update the quality CI matrix to Node 22.22.2 and 24.x. Retain Node 22 type definitions to check against the minimum supported API.

### Fixed

- Compile the CLI once per process-test suite instead of rebuilding it for each subprocess invocation.
- Keep temporal-assertion fixtures in LF format for deterministic cross-platform hashes.

## 1.9.1 — Responsive search results

- Render search passages with document names, page references and excerpts instead of serializing the complete retrieval/graph payload into a table. Explain empty results and the difference between Search and Chat.
- Bound generic object-table cells and column widths to prevent large Unicode payloads from blocking the terminal after a successful tool call. Explicit JSON remains complete.
- Clarify that the tool catalogue is a reference for MCP clients and API integrations; selecting a catalogue entry does not execute it.

## 1.9.0 — Live chat commands and roomier menus

- Show local slash-command suggestions while typing, filtered by prefix with arrow navigation, Tab completion, Enter selection and Escape dismissal. Keep exact commands, arguments, normal readline editing and unknown-command protection.
- Preserve multiline bracketed paste until explicit submission and clean up terminal/paste mode on completion or interruption. Keep the standard prompt for scripts, CI and dumb terminals.
- Fit feature menus to terminal height, add text-backed main-menu icons and show up to 15 catalogue entries. Keep all options reachable without forcing long space lists onto the screen.
- Share the command catalogue between the fallback picker and live suggestions. No new model call, authentication mechanism or settings write is introduced.

## 1.8.0 — Language and default-space preferences

- Add offline Settings for FR/EN/automatic language and catalogue-validated default-space selection. Keep invocation-only `--lang` overrides separate from saved preferences.
- Share the effective language across core terminal flows, command help and the default Chat response. Preserve command tokens, machine JSON and original server data.
- Show safe instance origins, language source and catalogue-checked default-space status in Health; explicit `--context` adds diagnostics without changing existing JSON output.
- Keep revoked defaults, environment overrides, catalogue failures and explicit scope distinct. Settings writes preserve credentials; live slash completion remains separate.

## 1.7.2 — Startup and presentation consolidation

- Bare `deposium` opens the menu in a terminal; offline/script help and explicit commands remain available.
- Move the existing wordmark to startup and fix the real Markdown extension import/types.
- General AI results distinguish received answers from verified document analysis; remove duplicate reasoning, confidence gauges and result logos.
- Keep JSON stdout and authentication noninteractive across legacy command families; retain explicit mutation confirmation.
- Reconcile user/developer documentation with actual commands, keyboard behavior, MCP resource boundaries and release/tag procedure.
- Repair the documented UI demo, add `npm run demo:ui`, and check its imports and execution on both supported Node versions. Clarify that it requires the CLI source checkout and uses synthetic fixtures.


## 1.7.1 — Tool catalogue details

- Replace truncated descriptions in the interactive Tools menu with a tool picker
  and complete reference view. Show reported parameter types, requirements,
  enums and defaults without executing the tool.
- Add `tools --show <name>` and `tools --show <name> --json` for direct inspection;
  the existing JSON list remains an array.
- Keep complete nested/conditional schemas available as raw JSON and distinguish
  advertised descriptions from execution, model and permission guarantees.

All notable changes to the Deposium CLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.7.0] - 2026-11-09

### Added

- Interactive chat shows elapsed waiting activity and phases derived from received events. Activity stops before tokens, prompts or errors and its timer is released on failure. Noninteractive/CI/dumb terminals stay unanimated.
- `/sources`, `/source <citation number>` and `/verify` make emitted source passages and detailed checks inspectable locally. Unknown/unavailable citations are not fabricated, later unavailable references supersede earlier metadata, and terminal controls are stripped from excerpts/names.
- References remain tied to the last completed answer and are cleared on a new question, history reset or actual space change. Failed turns do not expose partial citation metadata.

### Changed

- Known verification types are grouped into readable categories. Amount/grounding warnings and review/block decisions remain visible; full descriptions and recommendations are available through `/verify` or `--verbose`.
- Source lists retain the server's citation numbers instead of only listing filenames and pages.

### Scope

- A single authorized SaaS timing probe received 93 token fragments in about 1 ms after 12.4 s, while metadata/tool events arrived earlier. This identifies burst delivery at the client boundary, not a CLI token buffer or a general performance benchmark. No artificial typewriter effect or server streaming improvement is claimed.
- The CLI source view displays emitted passages; PDF/browser opening, unified FR/EN settings and live slash completion remain separate work.

## [1.6.1] - 2026-11-09

### Fixed

- Rebuild the public interactive menu around document chat, named-space search, corpus statistics and diagnostics. Move technical operations to an explained advanced menu and stop offering server-internal routing/database administration as user actions.
- Send optional textual prior context to Compound AI and retain only successful exchanges.
- Decode bounded nested MCP envelopes for terminal output, show business metrics and describe UI resources without executing HTML or counting response blocks as documents. Explicit JSON keeps raw tool content.
- Remove fabricated tenant/space defaults from shared command scope; omit an unspecified tenant for server resolution and require a real space. Interactive selection uses the authorized named catalogue.
- Reject failed/malformed tool catalogues and nested protocol errors instead of reporting success or an empty list. Correct the success spinner ordering.
- Keep space and corpus-statistics JSON stdout free of progress banners, including an empty space catalogue.

### Scope

- This is the first U1 reliability lot. Unified language/settings, activity indicators, live slash completion and full direct-command qualification remain separate milestones.
- No MCP authorization restriction was weakened. The normal-user production corpus read returned the reported 126 documents without a tenant override; no production mutations or model benchmarks were launched.

## [1.6.0] - 2026-11-09

### Added

- Interactive global npm installs detect a newer public stable CLI version and offer a confirmed update and restart with the same arguments. Checks are bounded, can be disabled, and do not run for scripts/JSON/CI or development installs.
- Chat chooses one authorized space and supports `/` + Enter, `/help`, `/spaces`, `/space`, `/clear`, `/history`, and `/exit`. A real space change clears conversation history; a rejected change preserves the previous context.

### Fixed

- Group verification notices after the answer and sources instead of interrupting streamed text. Accept current source name/page aliases and explicitly label unavailable source identities rather than printing `undefined`.
- Search omits fabricated tenant identities and requires an explicit or configured space. Search, tools, health and file read JSON output stays parseable, including empty catalogues and authentication failures.
- Confirmed self-updates bind lookup and installation to the public npm registry, verify the installed version, preserve credentials/configuration, and forward shutdown while waiting for the child process to close.
- Require Axios 1.21+, upgrade glob to the patched 14.x baseline and Vitest/coverage to 4.1.12. Regenerate the stale Bun lockfile from the audited npm resolutions; retain the Node 22.13+/24 runtime contract.

### Scope

- The MCP endpoint remains a remote server; updating the CLI does not deploy it. Source commits become public npm code only after maintainer approval of the staged package.
- These journeys do not qualify every legacy command or a local model alternative. Combined space scopes and global canonical citation resolution retain their separately documented limits.

## [1.5.3] - 2026-09-27

### Fixed

- `upload-batch` and validation's `missing_document` upload now send the gateway's JSON file contract, including base64 content, MIME type, size, and nested destination options. Validation also surfaces a per-file failure returned with HTTP 207.
- Batch upload streams that JSON request one file at a time, bounding client-side buffering while retaining one batch request.

## [1.5.2] - 2026-09-26

### Changed

- Unset API and Edge URLs now target Deposium SaaS; local development must set both URLs explicitly.
- Merging a new package version into `main` now automatically stages an npm release for maintainer approval. Version tags and manual dispatch remain supported; an existing staged or public version is not staged again. The docs rebuild is no longer triggered before approval.

### Fixed

- HTTP 403 diagnostics distinguish plan feature locks, Cloudflare browser challenges, and key permission failures across tool calls, chat streams, and REST requests.
- Updated the Vitest development stack to 4.1.11 to address its moderate path traversal advisory.
- Synchronized the Bun lockfile with the patched Vitest and transitive dependency versions in the npm lockfile; frozen installs and security audits pass with both package managers.

## [1.5.1] - 2026-08-20

### Fixed

- MCP requests now use a UUID v4 that remains stable across transport retries.
  This lets the MCP 2026 catalog observer pair legacy and modern observations
  without counting one user operation multiple times.

### Changed

- Refreshed direct and development dependency baselines.
- CI now validates Node.js 22.13 and 24; npm releases build on Node.js 24.
- Successful npm releases notify the documentation site to rebuild on a
  best-effort basis.

## [1.5.0] - 2026-07-05

A CLI ↔ backend drift-correction release. A multi-agent audit of the CLI
against the current MCP backend (find → adversarial-verify → synthesize)
surfaced tool-contract, SSE, and HITL divergences; every fix below
consumes an event/field/endpoint the backend already exposes. Four
previously-broken commands work again, several silent no-op flags now
function, chat surfaces verification/trust signals, and the docs were
reconciled against the shipped command surface.

Test suite: 478 → 511.

### Breaking

- **`corpus improve`**: the `--focus <coverage|quality|diversity>` flag is
  removed (it mapped to nothing server-side). Use the new **required**
  `--type <improvement_type>` flag instead (enum: `add_missing_topics`,
  `remove_duplicates`, `enhance_metadata`, `optimize_chunking`,
  `improve_embeddings`, `update_stale_content`, `diversify_sources`),
  optionally chained with `--evaluation-results <json>`.
- **`--on-ambiguous=pick-first`** no longer auto-approves confirm-before-
  action gates. It now prefers the server's `default_choice.value` and,
  absent one, returns `skip` for confirm gates (the safe choice) instead
  of `approve`. Unattended runs no longer execute side-effecting steps the
  server intended to withhold. Scripts relying on the old auto-approve
  behavior must switch to `--on-ambiguous=prompt` or a custom handler.
- **`eval metrics --user-id`** and **`eval feedback --feedback`** are now
  required (the backend schema requires them; they previously failed
  silently or were dropped).

### Fixed

- **`evaluate code`** now runs the E2B sandbox (`evaluate_code`) instead of
  silently invoking a static code-analysis tool over the server's own repo.
- **`files check <id>`** now returns a real integrity/indexation summary via
  `GET /api/v1/documents/:id` (`doc_status`, `search_enabled`, `num_pages`,
  `mime_type`, `size`) instead of calling a code-security scanner that
  always errored.
- **`corpus improve`** / **`eval feedback`** / **`eval metrics`** — outbound
  payloads now match the backend Zod contracts (camelCase where required,
  required keys present). These commands previously failed validation.
- **`search --fts`** now routes to the dedicated `search_bm25_ranked` tool
  (real BM25 full-text search); it was a silent no-op returning default
  vector results.
- **`eval dashboard --time-range`**, **`corpus monitor`**,
  **`corpus evaluate --metric`**, **`corpus drift`** — flags that were
  silently dropped by the backend schema now send the correct keys/enums
  (`timeRange`, `action` + `alert_threshold`, `metrics[]`, `baseline_date`
  + `sensitivity`).
- **`deposium validate`** no longer 406s before it starts — the SSE POST
  helper now sends the `Accept: application/json, text/event-stream` header
  that `/mcp` requires.
- **Chat inline HITL gates** (scope, source, exhaustive-confirm,
  clarification) are now resumable: they carry no `correlation_id`, so the
  CLI resumes them by re-POSTing `/chat-stream` with `chat_prompt_context`
  instead of hitting `/api/agent-resume` (which 400'd and silently dropped
  the user's answer).
- **Chat final answers** are now the cleaned, verified text: the CLI
  consumes `answer_replace` / `answer_verified` and re-renders, instead of
  showing and storing the raw pre-verification draft (chart-JSON dumps,
  un-swapped text).
- **Declining the exhaustive-analysis confirm gate** now actually runs a
  quick search (via top-level `analysis_effort: 'quick'`), instead of
  silently running the multi-minute exhaustive analysis anyway.

### Added

- **Guardian trust signals in chat**: `verification` and `answer_blocked`
  events are surfaced — blocked answers show their issues + recommendation
  and are not persisted as the assistant response.
- **`type='form'` HITL gates** (connector-config, report-parameters) are now
  rendered per-field in chat instead of throwing "not yet supported".
- **`corpus monitor --action <start|stop|status>`**,
  **`corpus drift --sensitivity <low|medium|high>`** flags.
- **Outbound tool-contract tests** (`src/__tests__/commands/tool-contract.test.ts`)
  asserting the exact payload keys per tool against the backend schemas, so
  future backend renames surface as CLI test failures instead of silent
  user-facing degradation.

### Docs

- Reconciled `docs/commands/{corpus,evaluate,search,files,chat}.md`,
  `docs/commands/README.md`, `docs/guides/on-ambiguous-flag.md`,
  `docs/guides/best-practices.md`, `README.md`, and `ROADMAP.md` with the
  shipped command surface (removed `--focus`, corrected `--fuzzy`/`--fts`
  descriptions everywhere fuzzy was still advertised as working, added
  `--type`/`--action`/`--sensitivity`, updated `pick-first` semantics and
  the `files check` behavior).
- **Corrected the documented production host.** The JSDoc examples and
  config/best-practices guides now point `DEPOSIUM_URL` at
  `https://app.deposium.ai` (and `DEPOSIUM_EDGE_URL` at
  `https://edge.deposium.ai`) — the reachable production hosts, verified
  live. The previous `.vip` MCP host documented before v1.5.0 does not
  resolve for external clients (`ENOTFOUND`); `app.deposium.ai` is the
  SolidStart host that serves `/api/cli/mcp`, `/api/auth/*`, and the tool
  endpoints.

## [1.4.3] - 2026-06-27

Security dep updates + SDK surface alignment. No runtime behavior change
for end-users; tooltip-level fix for SDK consumers.

### Security

- **npm audit fix** clears 3 transitive advisories that had been on
  every recent PR's Security Audit check:
  - `form-data` HIGH (transitive via axios)
  - `vite` HIGH (transitive via vitest)
  - `js-yaml` MOD
  All resolved within semver — no major bumps. Lockfile-only change;
  the CLI binary shipped to npm is unchanged in behavior.

### Internal

- **`esbuild` dev-dep bumped 0.28.0 → 0.28.1** via Dependabot (#14),
  closing a transitive LOW advisory.

### Documentation

- **`MCPClient` JSDoc `@example` URLs aligned to prod** (#16). The
  three example references to `https://api.deposium.io` (a domain
  that never existed) are replaced with `https://mcp.deposium.ai`.
  IDE tooltips for `new MCPClient(...)` now show the real endpoint
  consumers should call. Ships via the `.d.ts` in the npm tarball.

## [1.4.2] - 2026-06-12

Second internal audit cycle — closes 5 HIGH-severity findings, 7 MEDIUM
bugs, and the bulk of the code-health backlog from the post-v1.4.1
audit. 478/478 tests pass.

### Security

- **`auth status` no longer leaks `dep_svc_*` service-keys**: the env-var
  and stored-credential paths now reject service-keys at the CLI
  boundary BEFORE transmitting them via `X-API-Key`. Previously the
  status check sent the key, got rejected, and the key landed in server
  access logs anyway. (#A5)
- **No more path-segment URL injection**: every interpolated ID in the
  client (documents, api-keys, validate reports) is now run through
  `encodeURIComponent`. Inputs like `../api-keys` or `1?admin=true`
  used to rewrite the request path; now they're properly escaped. (#A3)
- **`benchmark corpus --queries=<file>` no longer leaks file content**:
  when the JSON parse fails on file-read content, the error message now
  only names the path and emits position info — never echoes the file
  body. Previously `--queries=/etc/hosts` would have spilled the first
  100 chars of `/etc/hosts` to stderr. V8's `JSON.parse` error message
  is also stripped of the snippet it embeds. (#B2)
- **`logout` actually logs out on partial-migration installs**: the
  legacy `apiKey` config slot is now cleared alongside the credentials
  store. Previously, on installs where the one-time encrypted-store
  migration didn't complete, the next `getApiKey()` resurrected the
  legacy key — `auth logout` looked successful but the user remained
  authenticated. (#B6)
- **`api-keys create/rotate` no longer duplicates the secret in
  stdout**: warning always goes to stderr (every format), JSON body
  always to stdout. `> out.json` now produces a clean parseable file
  instead of human warning text prepended to the JSON. Interactive
  users still see the loud one-time alert. (#B7)

### Fixed

- **`validate --json` propagates exit code 1 on failure**: the previous
  release exited 0 even when the run failed — CI scripts that piped
  the JSON to `jq` and checked `$?` got false-positive success. (#A1)
- **SSE chunk dispatch no longer swallows consumer-callback errors**:
  `handleSSEChunk`'s catch is now narrowed to `JSON.parse` only. SDK
  consumers' `onToken` / `onMetadata` / `onChatPrompt` errors now
  propagate instead of being silently lost — fixes "stream looks
  stalled" symptoms. (#A2)
- **SSE multi-line `data:` payloads concatenated correctly**: per spec,
  multiple `data:` lines in one event are joined with `\n`. Previously
  each new line overwrote the previous one. Also accept the
  space-less `data:foo` form the spec allows. (#B3)
- **`validate-hitl-form` has an exhaustive switch on
  `waiting_for`**: a server adding a 4th `chat_prompt` discriminant no
  longer falls through to `undefined` and tripping a downstream NPE.
  TypeScript also flags client/server drift at compile time. (#B4)
- **`--on-ambiguous=dump` flushes stdout before exiting**: replaces
  `console.log(json); process.exit(0)` with
  `process.stdout.write(json, () => process.exit(0))` so the JSON
  reaches downstream `| jq` consumers even on slow pipes. (#B5)

### Changed

- **`compound analyze --clear` / `--show-history` removed**: those
  flags were no-ops on the standalone command (one-shot process, no
  history to clear). Use `deposium chat` or `deposium interactive`
  for a REPL with persistent history. (#C11)
- **`upload-batch --parallel` removed**: advertised "reserved for
  future use" but never read. (#C5)
- **`parseIntOrThrow` is strict**: `deposium logs view --limit=100GB`
  used to silently use `100`; now it errors with `--limit must be an
  integer (got: "100GB")`. Any user accidentally passing garbage gets
  a clearer signal. (#C9)
- **`intelligence summarize <results>` and `leanrag aggregate <results>`
  help strings no longer claim to support `-` for stdin**: stdin
  reading isn't implemented (the action throws "not yet supported");
  the help text was lying. (#C6)
- **Doc correction in CLAUDE.md**: the Security Requirements section
  no longer claims `safeParseJSON` is Zod-validated. The helper wraps
  `JSON.parse` with sanitized error messages; runtime shape validation
  is tracked as a follow-up. (#B1)

### Internal

- **`runMcpTool` helper kills 59 callsites**: the
  `callTool → check isError → exit → format` boilerplate that repeated
  across 16 command files is now centralized in
  `src/utils/command-helpers.ts`. Net −191 LOC on `src/commands/`.
  One callsite (`benchmark compare`) stays inline because it needs
  to skip failures and continue the loop. (#C1)
- **`client/mcp-client.ts` split**: the 997-line module is broken into
  4 focused files — `mcp-client.ts` (slim class + HTTP API), new
  `client/sse-stream.ts` (chat / agent-resume helpers), new
  `client/validate-stream.ts` (pause/resume protocol), and new
  `client/http-errors.ts` (single source of truth for the
  "Cannot connect to Deposium API" wording previously duplicated 5×).
  Resolves the `max-lines` lint warning that had been on the file
  since v1.4.0. (#C2, #C13)
- **`chat` and `validate` now use `initializeCommand()`**: they used
  to hand-roll the 4-line `getConfig → getBaseUrl → ensureAuthenticated
   → new MCPClient` bootstrap that every other command had moved off
  long ago. (#C3)
- **`.requiredOption()` unified**: `evaluate feedback` (3 flags),
  `duckdb connect` / `federate`, `mermaid generate` — 6 sites that
  hand-rolled `if (!opt) console.error; process.exit(1)` now use
  commander's idiomatic check. (#C10)
- **Dead exports removed**: `sleep`, `sanitizeErrorData`,
  `isRetryableError` (internals.ts), `DEFAULT_VALIDATE_TOOL`
  (mcp-client.ts), `CommandContext`, `InitializeOptions` (command-
  helpers.ts), `ValidateRenderOptions` (validate-events.ts), and a
  vestigial re-export of `isErrorWithCode` / `hasErrorCauseWithCode`.
  (#C4)

## [1.4.1] - 2026-05-25

### Security

- Resolved moderate-severity advisory **GHSA-jxxr-4gwj-5jf2**
  (brace-expansion DoS) transitively via `npm update`.

### Internal

- In-range dependency refresh: axios 1.16.1, vitest 4.1.7,
  `@typescript-eslint/*` 8.59.4, inquirer 13.4.3, ora 9.4.0, tsx 4.22.3,
  prettier 3.8.3, dotenv 17.4.2, eslint 9.39.4, and others. No public
  API change; 453/453 tests pass.

## [1.4.0] - 2026-05-16

Internal audit cycle — fixes for one production-blocking bug, one
security inconsistency, and a sweep of UX / hygiene issues.

### Fixed

- **`chat` HITL resume now goes through Edge Runtime** in the default
  (non-`--direct`) mode. Previously the initial stream hit Edge but the
  resume POST hit the direct MCP URL — which is not exposed in
  production — so any `chat_prompt` pause failed immediately after the
  user picked an option.
- **`upload-batch` is now subject to the same security posture as every
  other command**: HTTPS enforcement on non-localhost URLs, the
  `dep_svc_*` service-key guardrail, and a consistent
  "Cannot connect to Deposium API" message on ECONNREFUSED.
- **Stored-key fallback in `ensureAuthenticated` only triggers on
  genuine network failure** (`ECONNREFUSED` / `ENOTFOUND` /
  `ETIMEDOUT` / `ECONNRESET`). A 5xx, timeout-with-response, or other
  server-side error now re-prompts instead of silently trusting the
  cached key — a revoked key behind a flapping server no longer keeps
  working locally.
- **`deposium config set api-key <value>` now routes through the
  separate credentials store** (chmod 0600 file) rather than the main
  config, and runs the service-key guardrail first.
- **`--json` mode on `deposium validate` forces `--on-ambiguous=fail`**
  by default. An explicit `--on-ambiguous=prompt` with `--json` is now
  rejected up front — previously, a TTY-side prompt could pollute the
  JSON report on stdout.
- **Numeric option parsers throw actionable errors** instead of pushing
  `NaN` to the server. `deposium search foo --top-k abc` now reports
  the flag and value client-side. Applies across ~30 callsites.
- **Interactive menu**: `intelligence > suggest` now prompts for
  tenant/space (was hardcoded `'default'`), and `evaluate > feedback`
  collects real input (was sending placeholder demo data).
- **SSE chat stream** queues multiple `chat_prompt` events instead of
  overwriting; warns when an unhandled `chat_prompt` arrives.
- **Auth error detection** no longer string-matches `ECONNREFUSED` in
  messages — uses structural error codes (i18n-safe).
- **`config.ts` plaintext migration** checks for `{`/`[` before
  attempting `JSON.parse`, so a corrupted-but-coincidentally-parseable
  ciphertext blob can't be misclassified as plaintext.

### Changed (breaking)

- **`deposium logs view --tail` removed.** The flag was a no-op — the
  server tool returned a single snapshot whether `--tail` was set or
  not. Use the absence of the flag, which still returns the snapshot.
- **`deposium upload-batch` no longer accepts `--api-key` / `--api-url`
  flags.** Use the standard precedence: `DEPOSIUM_API_KEY` /
  `DEPOSIUM_URL` env vars, then config file, then prompt. The
  undocumented `DEPOSIUM_API_URL` env var is also removed.
- **`deposium corpus realtime-eval` renamed to `eval-snapshot`**
  (alias kept for back-compat). The command was always a one-shot
  call, never a recurring stream; the new name reflects that. The
  `--interval` flag is the server-side window size, not a poll
  interval.
- **Config keys `silent-mode` and `output-format` removed.** They
  were saved but never read. Use the per-command `--silent` and
  `--format` flags. The matching env vars (`DEPOSIUM_SILENT`,
  `DEPOSIUM_OUTPUT`) are also retired.
- **`evaluate feedback` + `query-history` payloads use snake_case**
  (`user_id`, `query_id`, `time_range`, `include_global`) to match
  the rest of the API.

### Internal

- New `utils/parsers.ts` helpers: `parseIntOrThrow`,
  `parseOptionalInt`, `parseFloatOrThrow`.
- New `client/internals.ts::withRetry` collapses four duplicated
  retry-on-transient-error loops (`callTool`, `listTools`, `health`,
  `listSpaces`, plus `authenticatedRequest`).
- New `utils/auth.ts::isNetworkDownError` classifies validation errors.
- `mcp-client.ts::uploadBatch` — multipart/form-data path with
  sequential reads (replaces the previous JSON+base64 batch).
- Tests: **453 passing** (was 432); +21 regression tests covering
  H1, H3, M1, M2, M4, M5, M8.

## [1.3.1] - 2026-05-06

### Fixed

- Final scrub of two leftover domain-specific identifiers in
  `src/client/types.ts` (JSDoc example) and a test fixture label.
  HEAD is now fully neutral.

## [1.3.0] - 2026-05-06

### Added — `deposium validate` command

- New command `deposium validate <dossier_id>` — runs the
  dossier-validation macro end-to-end (N1 per-thematic + N2
  cross-document + HITL). Streams 11 SSE events from the `validate:*`
  namespace, pauses interactively on `chat_prompt`, uploads missing
  pieces via the API gateway's `/api/v2/files/batch-upload`, and
  resumes via a `tools/call` re-call (Mode A: re-classify after upload —
  Mode B: structured `hitl_response`). See
  [docs/commands/validate.md](commands/validate.md) for the full
  reference.
- Flags: `--level 1|2|both`, `--on-ambiguous prompt|fail|dump` (3-mode
  subset of chat — `pick-first` is omitted because validate emits only
  `chat_prompt type='form'`), `--language fr|en`, `--run-id` (resume an
  existing paused run), `--json` (silent stream + report fetch to
  stdout), `--verbose` (per-document classification and per-requirement
  N1 verdicts).
- New SDK surface (re-exported from the package main entry):
  - `MCPClient.validateDossier(input, handlers)` — orchestrates the
    `tools/call` SSE loop, transparently driving the Mode A / Mode B
    resume protocols on every `chat_prompt`.
  - `MCPClient.fetchValidateReport(runId)` — fetches the canonical
    report JSON from `GET /api/v1/reports/<run_id>?format=json`. The
    report is separated from the SSE stream so the stream stays lean
    (large `chat_history` and N2 evidence stay off the wire) and the
    fetch is idempotent.
  - Types: `ValidateLevel`, `OnAmbiguousModeValidate`,
    `ValidateToolInput`, `ValidateChatPrompt`, `ValidateEvents` (every
    `validate:*` payload as a tagged union), `ValidateReportJson`,
    `ValidateStreamHandlers`, `HitlDecision`, `HitlResponse`, plus
    typed form-field shapes (`ValidateFormFieldSelect`,
    `ValidateFormFieldFileUpload`, `ValidateFormFieldText`).

### Added — programmatic SDK entry point

- New `src/index.ts` module re-exports the public surface (`MCPClient`,
  `MCPAuthError`, all chat-stream + self-service + validate types).
- `package.json` `main` switched from `dist/cli.js` to `dist/index.js`,
  with the CLI binary still wired via `bin`. Programmatic consumers
  can now `import { MCPClient } from '@deposium/cli'` without the
  package triggering CLI argv parsing on import.
- `types: dist/index.d.ts` added so editors find the public types from
  the package main entry.

### Fixed

- `MCPClient.postStream` (used by both `chatStream` and the new
  `validateDossier`) now normalizes ECONNREFUSED to the same friendly
  "Cannot connect to Deposium API at &lt;baseUrl&gt;" message every other
  client method emits. Previously a server-down condition surfaced as a
  raw `TypeError: fetch failed`. Same fix applied to
  `uploadFileForValidate` so Mode A uploads during a `validate` pause
  get the same UX. ([src/client/mcp-client.ts](../src/client/mcp-client.ts),
  [src/utils/validate-file-upload.ts](../src/utils/validate-file-upload.ts))
- `validate --json` no longer leaks Mode A upload progress lines
  (`[upload] <path>...`) onto stdout — they were polluting the JSON
  report and breaking downstream `jq` consumers. The interactive
  status logs are suppressed when `--json` is on.

### Status

This release ships **client-side code + unit tests against the frozen
upstream `validate:*` SSE event contract**. The server-side macro that
emits these events lands in a follow-up rollout — end-to-end
integration testing happens once both sides converge. Mock fixtures
mirror the wire contract bit-for-bit, so any contract drift surfaces
in unit tests via the renderer's exhaustiveness check before any
production run.

### Tests

- 5 new test files plus targeted guards in existing suites:
  - `validate-events.test.ts` — 28 tests (renderer per event + silent
    + verbose toggles + verdict glyph mapping + final pass/fail logic)
  - `validate-hitl-form.test.ts` — 17 tests (mode dispatch, every
    `waiting_for` discriminant, `skip` keyword, file-path validator)
  - `validate-file-upload.test.ts` — 9 tests (multipart POST, response
    shape normalization, 401 → `MCPAuthError`, generic HTTP errors,
    ECONNREFUSED normalization)
  - `validate-dossier.test.ts` — 9 tests (single-stream happy path,
    failure terminal, JSON-RPC envelope shape, Mode A + Mode B resume
    loops, `fetchValidateReport` 200/404)
  - `commands/validate.test.ts` — 17 tests (parsers + arg forwarding
    + `--json` + exit-code semantics)
- +1 guard in `mcp-client.test.ts > chatStream` for ECONNREFUSED
  normalization.
- 348 → 429 tests, all green. Lint clean (only the pre-existing
  `mcp-client.ts` file-size warning), typecheck clean.

### Documentation

- `docs/commands/validate.md` — new command reference (flags, examples,
  exit codes, SSE event vocabulary, report fetch, programmatic use).
- `docs/guides/on-ambiguous-flag.md` — extended to cover validate's
  3-mode subset and the Mode A / Mode B resume protocol (distinct from
  chat's `/api/agent-resume`).
- `docs/guides/best-practices.md` — new "Validate a dossier"
  workflow recipe with both interactive and CI patterns.
- `README.md` — command index updated (24 entries; `validate` added).

## [1.1.7] - 2026-04-25

### Added — Service-key guardrail

- The CLI now rejects `dep_svc_*` API keys at startup with an actionable
  message. Service-keys are issued for **server-side** inter-process
  authentication only; the CLI is invoked by a human and must use a
  user-key (`dep_live_*` / `dep_test_*`). The check fires for env-var,
  stored credential, and interactive-prompt paths; rejection happens
  before any HTTP call. ([src/utils/auth.ts](../src/utils/auth.ts))

  Source-aware error message points the user at the exact place to fix:
  `DEPOSIUM_API_KEY env var`, `~/.deposium/credentials`, or the prompt.

### Changed

- `MCPAuthErrorCode` enum gains `'accept_invalid'` to mirror the
  canonical 9-code list shipped by the upstream AUTH_ERROR contract.
  The CLI itself never triggers this code (it sets
  `Accept: application/json, text/event-stream` on every request), but
  exporting the full enum keeps SDK consumers in sync with the
  upstream contract.

### Tests

- 8 new tests in `auth.test.ts`: env-var `dep_svc_*` rejection (pre-server-call),
  stored `dep_svc_*` rejection, prompt-validate rejecting pasted
  service-keys, and 5 unit tests for `assertNotServiceKey()` covering
  all sources + error-message contents.
- 340 → 348 tests, all green.

## [1.1.6] - 2026-04-25

### Changed (internal refactor — no user-visible changes)

- `src/client/mcp-client.ts` split into 4 files for maintainability:
  - `src/client/types.ts` — all public type/interface declarations
    (`MCPTool`, `MCPSpace`, `MCPDocument`, `SSE*`, etc.)
  - `src/client/auth-error.ts` — `MCPAuthError`, `MCPAuthErrorCode`,
    `buildAuthError`
  - `src/client/internals.ts` — retry classification, request-id
    generation, axios-error normalization helpers
  - `src/client/mcp-client.ts` — `MCPClient` class only
- `mcp-client.ts` re-exports every moved symbol so existing imports
  (`import { MCPTool } from './client/mcp-client'`) keep working without
  changes. The new files are an additional import surface, not a breaking
  one.
- `MCPClient.authenticatedRequest` cyclomatic complexity reduced from 21
  to under the 15 ceiling by extracting `dispatchHttp` (HTTP method
  dispatch) and `throwForKnownAxiosError` (ECONNREFUSED / 401 / 404
  mapping) helpers.
- `MCPClient.parseSSEStream` no longer uses a non-null assertion on
  `response.body` — narrowed via an early-throw check.

### Tests

- New "Wire format guard" describe block in `mcp-client.test.ts` —
  pins HTTP method + path + body shape for all 13 public client methods
  (`callTool`, `listSpaces`, `listDocuments`, `getDocument`,
  `deleteDocument`, `listApiKeys`, `createApiKey`, `deleteApiKey`,
  `rotateApiKey`, `getApiKeyUsage`, plus query-string edge cases).
  Refactor was performed *after* this guard landed — server contract
  preserved bit-for-bit.
- 328 → 340 tests, all green.

## [1.1.5] - 2026-04-25

### Fixed

- `ensureAuthenticated()` now honors `DEPOSIUM_API_KEY` env var as a fast
  path, mirroring `getConfig().apiKey` resolution priority. Previously the
  helper checked only the stored credential, so CI/CD usage with env-only
  config triggered the interactive prompt despite the key being available.
  ([src/utils/auth.ts](../src/utils/auth.ts))

### Changed

- `deposium auth status` now displays the active key **source** —
  `DEPOSIUM_API_KEY env var` (with a "overrides stored credentials" hint) or
  `stored credentials`. Clarifies which credential is in effect when both
  are set.
- `docs/commands/auth.md` rewritten — was stale (Feb 2025 revision, referenced
  the legacy `~/.deposium/config.json` API key path before credentials store
  separation, wrong header case `X-Api-Key` instead of `X-API-Key`).
- `docs/guides/configuration.md` — new "Resolution Priority" section under
  Authentication clarifying env-var-wins behavior and the `auth logout`
  caveat (env var is not unset by logout).

### Tests

- 4 new tests in `auth.test.ts` covering the env-var fast path: short-circuit,
  whitespace trimming, env-over-stored priority, empty-env fallback to stored.
- 324 → 328 tests, all green.

## [1.1.3] - 2026-04-25

### Added — Structured MCP auth errors

The CLI now exposes structured authentication errors when the server returns
the new `/api/cli/mcp` 401 shape (deposium_API commit `HASH`):

```json
{ "error": "MCP Auth Error", "message": "Invalid API key format",
  "error_code": "format_invalid", "hint": "...", "docs": "..." }
```

- New exported class `MCPAuthError extends Error` with `errorCode`, `hint`,
  `docsUrl` properties — switch on `errorCode` for stable programmatic handling.
- New exported type `MCPAuthErrorCode` — stable enum: `key_missing`,
  `format_invalid`, `key_invalid`, `permission_denied`, `rate_limited`,
  `auth_unavailable`, `auth_timeout`, `auth_internal_error`, `unknown`.
- New helper `buildAuthError(responseData)` — internal, used in 5 401
  handlers (`callTool`, `listTools`, `health`, `listSpaces`,
  `authenticatedRequest`, SSE `chatStream`/`resumeAgent`). Returns `MCPAuthError`
  for structured responses, falls back to plain `Error` for legacy shapes.
- Error `message` includes `hint` (prefixed 💡) and `docs` URL (📖) — printable
  as-is for end-user output.
- `docs/development/error-codes.md` — full reference + switch-pattern example.

### Changed
- 5 inline 401 handlers in `src/client/mcp-client.ts` consolidated to use
  `buildAuthError()` — was duplicated 5x with slightly different fallbacks.

### Tests
- 4 new tests in `mcp-client.test.ts` covering structured/legacy/SSE paths
- 320 → 324 tests, all green

## [1.1.2] - 2026-04-25

### Removed
- Internal planning docs that had been checked in (not relevant to consumers).

## [1.1.1] - 2026-04-25

### Added
- `docs/guides/best-practices.md` — new "Self-service Workflows" section with 4 end-to-end recipes (onboarding, API key lifecycle, inventory cleanup, pre-flight health check)

## [1.1.0] - 2026-04-25

### Added — Self-service management (3 new commands)

#### `deposium space` — workspace management

- `space list` (alias `ls`) — `GET /api/spaces`
- `space show <id>` (alias `info`) — filter list client-side (server has no `GET /api/spaces/:id` yet)
- `space create <name> [--description]` (alias `new`) — MCP `deposium_admin` macro with `operation=create_space` (experimental — depends on MCP layer accepting CLI keys)

#### `deposium files` — document management

- `files list [--space <id>] [--limit N] [--offset N]` (alias `ls`) — `GET /api/v1/documents/`
- `files show <id>` (alias `info`) — `GET /api/v1/documents/:id`
- `files check <id>` (alias `validate`) — MCP `check_file` tool (experimental, same caveat as `space create`)
- `files rm <id>` (alias `delete`) — `DELETE /api/v1/documents/:id` with inquirer confirmation (use `-y` to skip)

#### `deposium api-keys` — server-side API key management (plan-gated)

- `api-keys list` (alias `ls`) — `GET /api/api-keys`
- `api-keys create -n <name> [-s scopes] [-t tier]` (alias `new`) — `POST /api/api-keys` with one-time secret display
- `api-keys delete <id>` (alias `rm`) — `DELETE /api/api-keys/:id` with confirmation
- `api-keys rotate <id>` — `POST /api/api-keys/:id/rotate` with confirmation + new-secret display
- `api-keys usage <id>` — `GET /api/api-keys/:id/usage`

### Added — Client API surface

- 5 new public interfaces in `src/client/mcp-client.ts`: `MCPSpace`, `MCPDocument`, `MCPDocumentDetail`, `MCPDocumentPagination`, `MCPApiKey`, `MCPApiKeyCreated`, `MCPApiKeyUsage`
- 9 new client methods: `listSpaces`, `listDocuments`, `getDocument`, `deleteDocument`, `listApiKeys`, `createApiKey`, `deleteApiKey`, `rotateApiKey`, `getApiKeyUsage`
- Internal `authenticatedRequest` helper that factorizes the retry-on-transient-errors loop + 401/404 error mapping (used by all new methods; older inline-retry methods kept as-is for now)

### Added — Testing

- 50 new tests across `space.test.ts` (14), `files.test.ts` (19), `api-keys.test.ts` (17)
- Full suite: 270 → **320 tests** in 27 test files
- `vitest.config.ts` with `testTimeout: 15000` (vitest 4.x default of 5s was tight under load)

### Added — Documentation

- `docs/commands/space.md`, `docs/commands/files.md`, `docs/commands/api-keys.md` — full per-command references
- README + `docs/commands/README.md` updated for the 3 new commands
- ROADMAP.md "Self-service management" section + v1.2 candidates moved (`files download`, connector commands, etc.)

## [1.0.4] - 2026-04-25

### Added — Test expansion
- **Tests**: `src/__tests__/chat-history.test.ts` — 28 new unit tests (was 0% covered, now 100%)
- **Tests**: 12 new tests in `auth.test.ts` for `ensureAuthenticated` + `promptApiKey` (auth.ts: 26% → ~100%)
- **Tests**: 8 new tests in `chat-hitl.test.ts` for `runChatTurn` HITL orchestration (chat.ts: 20% → 47%)

### Changed
- **Testing**: Suite total 156 → 204 tests
- **Coverage**: Statements 72% → 76% globally

## [1.0.3] - 2026-04-25

### Added
- **Helper**: `resolveTenantSpace(options, config)` exported from `command-helpers.ts` — replaces 22 duplicated lines across 8 commands
- **Docs**: JSDoc on 8 public exports of `src/utils/config.ts` (setConfig, deleteConfig, resetConfig, getConfigPath, setApiKey, deleteApiKey, hasApiKey, getCredentialsPath)
- **Docs**: JSDoc block on re-exports in `command-helpers.ts` (isErrorWithCode, hasErrorCauseWithCode, getErrorMessage)

### Changed
- **Type safety**: `MCPClient.callTool` args type tightened (`Record<string, any>` → `Record<string, unknown>`); removed `eslint-disable` comment
- **Refactor**: 8 commands (benchmark, corpus, evaluate, graph, intelligence, leanrag, mermaid, search) now use `resolveTenantSpace` helper
- **Comments**: Clarified intent of try/catch-as-control-flow in benchmark.ts and upload-batch.ts
- **Docs**: CLAUDE.md sync — version bump, test count, removed stale `logger.ts` reference, added `chat-history.ts`

## [1.0.2] - 2026-04-25

### Changed
- **Dependencies**: Updated 9 packages within semver range (no breaking changes)
  - @typescript-eslint/* 8.56.1 → 8.59.0
  - @vitest/coverage-v8, vitest 4.0.18 → 4.1.5
  - dotenv 17.3.1 → 17.4.2
  - inquirer 13.3.0 → 13.4.2
  - lint-staged 16.3.1 → 16.4.0
  - ora 9.3.0 → 9.4.0
  - prettier 3.8.1 → 3.8.3

### Fixed
- 3 moderate vulnerabilities resolved via `npm audit fix`:
  - axios — Cloud Metadata Exfiltration via Header Injection Chain (GHSA-fvcv-3m26-pcqx)
  - brace-expansion — Zero-step ReDoS (GHSA-f886-m6hf-6m8v)
  - follow-redirects — Auth headers leaked to cross-domain redirects (GHSA-r4q5-vmmm-2653)

## [1.0.1] - 2026-04-24

### Added — First public open-source release on npm

#### Phase I Item 5 — HITL chat (Human-In-The-Loop)
- **HITL**: `chat_prompt` SSE event type + `onChatPrompt` callback in `MCPClient` (`src/client/mcp-client.ts`)
- **HITL**: `MCPClient.resumeAgent(url, correlationId, { value | values })` — POST to `/api/agent-resume`, streams the continuation
- **HITL**: `deposium chat --on-ambiguous=<prompt|fail|dump|pick-first>` (TTY-aware default)
- **HITL**: `inquirer` picker rendering for `type='choice'` and `type='confirm'` prompts
- **Tests**: 14 tests in `chat-hitl.test.ts` (mode dispatch, TTY defaults, resumeAgent POST shape, SSE chat_prompt parsing)
- **Docs**: `docs/guides/on-ambiguous-flag.md` — user-facing policy reference

#### Security hardening
- **Security**: Config encryption via `Conf({ encryptionKey })` with AES-256-GCM (scryptSync machine-derived key)
- **Security**: API key isolated in separate `~/.deposium/credentials` file (encrypted, chmod 0600)
- **Security**: `enforceUrlSecurity()` — non-localhost HTTP connections refused by default
- **Security**: `--insecure` global flag + `DEPOSIUM_INSECURE` env var for override
- **Security**: Config directory chmod 0700, config files chmod 0600
- **Security**: Automatic migration of plaintext config to encrypted (backup `.plaintext.bak`)
- **Networking**: Chat streams routed via Edge Runtime gateway (`/chat-stream`) with auth + rate-limiting
- **Networking**: `DEPOSIUM_EDGE_URL` env var + `edgeUrl` config key (default `localhost:9000`)
- **Networking**: `--direct` flag on chat command for dev bypass (with warning)
- **Networking**: 429 rate-limit handling with Retry-After header and tier info
- **Deprecation**: `DEPOSIUM_MCP_DIRECT_URL` / `mcpDirectUrl` marked deprecated (use `DEPOSIUM_EDGE_URL`)

#### Open-source publication plumbing
- **Project**: LICENSE (MIT), SECURITY.md, CODE_OF_CONDUCT.md
- **Project**: GitHub Actions `publish.yml` — npm publish with provenance on tag `v*.*.*`
- **Project**: package.json `files` (scope tarball), `publishConfig.access=public`, `homepage`, `bugs`
- **Project**: Discord community link in security/conduct contacts
- **Cleanup**: Removed cross-repo references to private `deposium_API`; rewrote git history via filter-repo to scrub names + paths from earlier commits

### Changed
- **Dependencies**: Major upgrades — conf 13→15, glob 11→13, mime-types 2→3, inquirer 12→13
- **Dependencies**: Patch/minor updates across the board
- **Dependencies**: Security overrides — minimatch >=10.2.4 (ReDoS), rollup >=4.59.0 (path traversal)
- **Node.js**: Minimum version bumped from 20 to 22 (engines field + CI)
- **Code quality**: All ESLint warnings resolved (67 → 0), `||` → `??` for nullish defaults
- **Code quality**: Removed dead logger module (344 LOC)
- **Tests**: 142 tests (was 137).

### Fixed
- CVE fix: minimatch ReDoS (CVE-2026-26996)
- CVE fix: rollup path traversal
- CVE fix: axios `__proto__` DoS (GHSA-43fc-jf86-j433)
- `--silent` no longer suppresses security warnings/errors

## [1.0.0] - 2024-12-27

### Added
- **Core Commands**
  - Authentication (`deposium auth login`, `deposium auth logout`)
  - Configuration management (`deposium config set/get/delete/reset`)
  - Health check (`deposium health`)
  - Tools listing (`deposium tools`)

- **Search Commands**
  - `deposium search` - Multi-mode search (vector, FTS, fuzzy, graph)
  - `deposium graph` - Knowledge graph operations (7 subcommands)
  - `deposium corpus` - Corpus statistics and monitoring (7 subcommands)

- **AI Commands**
  - `deposium compound` - Compound AI reasoning
  - `deposium intelligence` - Intelligence analysis
  - `deposium dspy` - DSPy pipeline execution
  - `deposium leanrag` - LeanRAG operations
  - `deposium chat` - Interactive AI chat mode
  - `deposium interactive` - REPL interactive mode

- **Data Commands**
  - `deposium upload-batch` - Batch document uploads
  - `deposium evaluate` - RAG evaluation
  - `deposium benchmark` - Model benchmarking (list, run, corpus, compare)
  - `deposium duckdb` - DuckDB integration
  - `deposium mermaid` - Diagram generation
  - `deposium query-history` - Query tracking
  - `deposium logs` - Server log management
  - `deposium ui` - Interactive dashboards

- **Infrastructure**
  - 137 unit/integration tests (Vitest)
  - Structured logging with levels
  - Retry logic with exponential backoff
  - Graceful shutdown handlers
  - HTTPS validation in production
  - CI/CD with GitHub Actions

## [0.1.0] - 2024-10-01

### Added
- **Initial Release**
  - Authentication (`deposium login`, `deposium logout`)
  - Configuration management (`deposium config`)
  - MCP tool invocation via HTTP
  - Multiple output formats (json, table, markdown)

---

## Links

- [README](../README.md) - Installation and usage guide
- [ROADMAP](../ROADMAP.md) - Future plans and best practices
- [Contributing](development/contributing.md) - Contribution guidelines
