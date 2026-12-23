# CLAUDE.md - Deposium CLI

This file provides guidance to Claude Code (claude.ai/claude-code) when working with this repository.

## Project Overview

Deposium CLI is an enterprise-grade command-line interface for the Deposium MCP (Model Context Protocol) API. It provides 26 operational commands for document search, knowledge graph operations, AI workflows, batch processing, dossier validation, and self-service management of spaces / documents / API keys.

**Package:** `@deposium/cli` (current version: `package.json`)
**Runtime:** Node.js `^22.22.2 || ^24.15.0 || >=26` (see `engines`); Bun 1.0+
**Test Framework:** Vitest (current test count: CI qualification report)

## Common Commands

```bash
# Development
npm run dev              # Run CLI in development mode (tsx)
npm run build            # Compile TypeScript to dist/
npm run typecheck        # Type check without emitting

# Testing
npm test                 # Run all tests
npm run test:watch       # Watch mode
npm run test:coverage    # With coverage report

# Code Quality
npm run lint             # ESLint check
npm run lint:fix         # ESLint auto-fix
npm run format           # Prettier formatting

# Build binaries
npm run build:bun        # Build single executable
npm run build:all        # Build for Linux, macOS, Windows
```

## Architecture

```
src/
├── cli.ts                 # Main entry point, Commander.js setup
├── chat.ts                # Interactive chat mode (HITL --on-ambiguous)
├── interactive.ts         # Interactive prompts
├── client/
│   └── mcp-client.ts      # MCP API client with retry logic + SSE streaming
├── commands/              # Command implementations (26 commands)
│   ├── auth.ts            # Authentication (login/logout)
│   ├── config.ts          # Configuration management
│   ├── ask.ts             # One question, one answer (text or JSON)
│   ├── call.ts            # Any MCP tool, plain JSON
│   ├── mcp.ts             # stdio relay to the MCP server, for AI assistants
│   ├── search.ts          # Multi-mode search
│   ├── graph.ts           # Knowledge graph operations
│   ├── temporal-assertion.ts # LOT 10 oracle: offline verify of temporal-assertion/v1 fixtures
│   └── ...                # Other commands
├── utils/
│   ├── auth.ts            # Token management
│   ├── config.ts          # Encrypted config + credentials store
│   ├── command-helpers.ts # initializeCommand, withErrorHandling, resolveSpace (ID or name)
│   ├── document-tools.ts  # Search and stats through the `deposium_*` tools
│   ├── chat-history.ts    # In-session conversation history (chat + compound)
│   ├── formatter.ts       # Output formatting (table/json/markdown)
│   └── errors.ts          # Error type guards
├── types/                 # TypeScript declarations
└── __tests__/             # Unit and integration tests
    └── commands/          # Command integration tests
```

## Key Patterns

### Command Initialization

All commands use the `initializeCommand()` helper from `src/utils/command-helpers.ts`:

```typescript
import { initializeCommand, withErrorHandling } from '../utils/command-helpers.js';

export const myCommand = new Command('my-command').action(
  withErrorHandling(async (options) => {
    const { client, config } = await initializeCommand();
    // Command logic here
  })
);
```

### Error Handling

- Prefer the `deposium_*` tools: the internal ones (`search_hub`, `corpus_stats`, `graph_*`) do not read spaces shared with the caller
- Use `withErrorHandling()` wrapper for all command actions
- MCPClient has built-in retry logic with exponential backoff
- Errors are sanitized before display (no stack traces in production)

### Configuration Priority

1. Environment variables (`DEPOSIUM_API_KEY`, `DEPOSIUM_URL`, etc.)
2. Config file (`~/.deposium/config.json`)
3. Interactive prompts

### Security Requirements

- HTTPS enforced: `enforceUrlSecurity()` throws for non-localhost HTTP (override with `--insecure`)
- Config obfuscated: `Conf({ encryptionKey })`, AES-256-CBC with a key derived from hostname + username. Not a secret: file permissions are the protection
- `.env` files are never loaded by the shipped CLI (`npm run dev` loads `.env` explicitly)
- The stored API key is bound to the origins it was saved for (`approveStoredKeyFor`); redirects never carry it to another host
- Server text goes through `terminalText` / `terminalData` before it is printed
- API key stored in separate `~/.deposium/credentials` (encrypted, chmod 0600)
- Chat streams go through the Deposium app (`/api/cli/*`: plan, credits, rate limits), or the Edge gateway set in `DEPOSIUM_EDGE_URL`
- JSON parsing wraps `JSON.parse` with sanitized error messages (`safeParseJSON`) — note this is a parse-only guard, NOT shape validation. Adding runtime Zod schemas for the 8 user-facing JSON inputs is tracked as a follow-up.
- No hardcoded credentials

## Testing Guidelines

- Tests located in `src/__tests__/` and `src/__tests__/commands/`
- Use `vi.mock()` for external dependencies
- MCPClient should be mocked in command tests
- Run tests before committing: `npm test`

## Environment Variables

| Variable                  | Description                          | Default                   |
| ------------------------- | ------------------------------------ | ------------------------- |
| `DEPOSIUM_API_KEY`        | API authentication key               | -                         |
| `DEPOSIUM_URL`            | Deposium server URL                  | `https://app.deposium.ai` |
| `DEPOSIUM_EDGE_URL`       | Own Edge gateway for chat (optional) | -                         |
| `DEPOSIUM_MCP_DIRECT_URL` | @deprecated — use DEPOSIUM_EDGE_URL  | `http://localhost:4001`   |
| `DEPOSIUM_INSECURE`       | Allow HTTP to non-localhost (`true`) | `false`                   |
| `DEPOSIUM_TENANT`         | Default tenant ID                    | -                         |
| `DEPOSIUM_SPACE`          | Default space ID                     | -                         |

Local development must set `DEPOSIUM_URL=http://localhost:3003` explicitly; an unset URL targets SaaS. Chat follows it unless `DEPOSIUM_EDGE_URL` is set.

## Code Style

- Prefer nullish coalescing (`??`) over logical OR (`||`) for defaults
- Use strict TypeScript types (avoid `any`)
- Follow existing patterns in similar commands
- Add JSDoc comments to exported functions
- Keep cyclomatic complexity below 15

## Documentation

- Main docs in `docs/` directory
- `ROADMAP.md` - Vision and planned features
- `docs/CHANGELOG.md` - Version history
- `docs/guides/configuration.md` - Config guide
- `docs/guides/best-practices.md` - Development tips

<!-- gitnexus:start -->

# GitNexus MCP

This project is indexed by GitNexus as **deposium_CLI** (250 symbols, 818 relationships, 20 execution flows).

GitNexus provides a knowledge graph over this codebase — call chains, blast radius, execution flows, and semantic search.

## Always Start Here

For any task involving code understanding, debugging, impact analysis, or refactoring, you must:

1. **Read `gitnexus://repo/{name}/context`** — codebase overview + check index freshness
2. **Match your task to a skill below** and **read that skill file**
3. **Follow the skill's workflow and checklist**

> If step 1 warns the index is stale, run `npx gitnexus analyze` in the terminal first.

## Skills

| Task                                         | Read this skill file                               |
| -------------------------------------------- | -------------------------------------------------- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/exploring/SKILL.md`       |
| Blast radius / "What breaks if I change X?"  | `.claude/skills/gitnexus/impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?"             | `.claude/skills/gitnexus/debugging/SKILL.md`       |
| Rename / extract / split / refactor          | `.claude/skills/gitnexus/refactoring/SKILL.md`     |

## Tools Reference

| Tool             | What it gives you                                                        |
| ---------------- | ------------------------------------------------------------------------ |
| `query`          | Process-grouped code intelligence — execution flows related to a concept |
| `context`        | 360-degree symbol view — categorized refs, processes it participates in  |
| `impact`         | Symbol blast radius — what breaks at depth 1/2/3 with confidence         |
| `detect_changes` | Git-diff impact — what do your current changes affect                    |
| `rename`         | Multi-file coordinated rename with confidence-tagged edits               |
| `cypher`         | Raw graph queries (read `gitnexus://repo/{name}/schema` first)           |
| `list_repos`     | Discover indexed repos                                                   |

## Resources Reference

Lightweight reads (~100-500 tokens) for navigation:

| Resource                                       | Content                                   |
| ---------------------------------------------- | ----------------------------------------- |
| `gitnexus://repo/{name}/context`               | Stats, staleness check                    |
| `gitnexus://repo/{name}/clusters`              | All functional areas with cohesion scores |
| `gitnexus://repo/{name}/cluster/{clusterName}` | Area members                              |
| `gitnexus://repo/{name}/processes`             | All execution flows                       |
| `gitnexus://repo/{name}/process/{processName}` | Step-by-step trace                        |
| `gitnexus://repo/{name}/schema`                | Graph schema for Cypher                   |

## Graph Schema

**Nodes:** File, Function, Class, Interface, Method, Community, Process
**Edges (via CodeRelation.type):** CALLS, IMPORTS, EXTENDS, IMPLEMENTS, DEFINES, MEMBER_OF, STEP_IN_PROCESS

```cypher
MATCH (caller)-[:CodeRelation {type: 'CALLS'}]->(f:Function {name: "myFunc"})
RETURN caller.name, caller.filePath
```

<!-- gitnexus:end -->

## Code Review Workflow

For non-trivial changes (> ~100 LOC, new modules, critical paths like auth / persistence / streaming / billing, or cross-repo contract changes), use the PR + `/ultrareview` workflow:

```
1.  git checkout -b feat/<topic>          # (or fix/, chore/, refactor/)
2.  Implement + tests + lint/format
3.  Commit + push -u origin feat/<topic>
4.  gh pr create --base main              # body: motivation + changes + test plan
5.  Wait for CI green
6.  User runs /ultrareview <PR#> in Claude Code   # billed to user's Anthropic credits; user-only
7.  Read findings via task-notification           # not via PR comment in current setup
8.  Apply fixes on the SAME branch                # additive commits, no amend
9.  Verify CI re-passes green
10. gh pr merge --squash <PR#>                    # (or --merge per repo convention)
11. Bump submodule pointer in deposium_fullstack parent in a SEPARATE commit
```

**Direct-push to `main` acceptable ONLY for:** one-line CI/docs fixes, hotfixes where speed beats review (signal in the commit message).

**Pitfalls:**

- `/ultrareview` is a **Claude Code slash command**, not a shell command. Only the user can launch it from an interactive Claude Code prompt — the agent cannot trigger it.
- Findings arrive via task-notification in the Claude Code session, not as a PR comment in the current setup.
- Do NOT bundle pre-existing lint/clippy warnings into a feature PR — open a dedicated `chore(lint):` PR instead so the diff stays reviewable.
- Submodule bump in `deposium_fullstack` parent is **always a separate commit**, never bundled with the feature PR (the feature lives in its own repo, the bump lives in the parent).

**Rationale:** Direct-push to main on `deposium_rust_worker` for Phase 0 + Phase 1B async-offline (2026-05-24) shipped 6 real bugs into local production state — including a ~96s worker outage on a persist misconfig and a context-drop regression that silently dropped LLM memory after persist abandons. The retro-PRs `/ultrareview` ran post-merge caught them all, but at the cost of a follow-up patch commit. Pre-merge review catches them cheaper.
