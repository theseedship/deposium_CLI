> Revision: 2026-11-09

# Command Reference

This directory documents CLI command families, including legacy/internal references.
Start with [the menu guide](../guides/interactive.md) and
[qualification/limits](../guides/qualification.md); inclusion here is not proof
that every operation is enabled for a public user key.

## Core Commands

- **[api-keys](api-keys.md)**: Manage server-side API keys (list/create/delete/rotate/usage).
- **[auth](auth.md)**: Authenticate the CLI (local credentials store).
- **[settings](settings.md)**: Language and an authorized default space (CLI 1.8.0+).
- **[config](config.md)**: Manage local configuration settings.
- **[health](health.md)**: Check connectivity and status of Deposium services.
- **[logs](logs.md)**: MCP server logs (platform operators only).

## Search & Discovery

- **[ask](ask.md)**: Ask one question, get an answer with its sources.
- **[search](search.md)**: Find passages, by meaning and keywords.
- **[graph](graph.md)**: Graph analysis and traversal.
- **[tools](tools.md)**: List available MCP tools.
- **[call](call.md)**: Call one MCP tool from a script.
- **[mcp](mcp.md)**: Connect an AI assistant with your saved key.

## AI & Intelligence

- **[chat](chat.md)**: Interactive AI chat mode.
- **[compound](compound.md)**: General server reasoning/research without a selected document space.
- **[dspy](dspy.md)**: Query diagnostics; routing remains server-internal.
- **[intelligence](intelligence.md)**: Query analysis, suggestions, and summarization.
- **[leanrag](leanrag.md)**: Disabled on the server today; hidden from the help.

## Data Management

- **[corpus](corpus.md)**: Corpus statistics and evaluation.
- **[duckdb](duckdb.md)**: Legacy server-internal database operations; unavailable with user keys.
- **[files](files.md)**: Manage documents — upload, status, list, show, check, rm.
- **[space](space.md)**: Manage workspaces — list, show, create.
- **[upload-batch](upload-batch.md)**: Former name of `files upload`.
- **[query-history](query-history.md)**: Track and analyze user query history.

## Validation

- **[validate](validate.md)**: Validate a dossier end-to-end
  (N1 per-thematic + N2 cross-document + HITL form prompts).
- **[temporal-assertion](temporal-assertion.md)**: Offline oracle for `temporal-assertion/v1`
  fixtures (checksums, chain verdicts, AT / AS OF snapshots). No configuration, no server.

## Evaluation & Metrics

These commands show how the server works inside. `--help` does not list them.

- **[benchmark](benchmark.md)**: OpenBench LLM benchmarking.
- **[evaluate](evaluate.md)**: Metrics, dashboards, and feedback submission.

## Utilities

- **[mermaid](mermaid.md)**: Diagram generation and querying.
- **[ui](ui.md)**: Fetch resources for a compatible MCP UI host.
