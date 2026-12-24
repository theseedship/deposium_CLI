> Revision: 2026-11-09

# Interactive terminal guide

The menu described here requires **CLI 1.6.1 or newer**. Compare `deposium --version`
with `npm view @deposium/cli version`: a merged change may still await npm approval.

After `deposium auth login`, run **`deposium`** in a terminal (CLI 1.7.2+).
`deposium interactive` and `deposium i` remain aliases for the same menu. Your
stored key is reused. No tenant or space UUID needs to be memorized for the menu.

Without a terminal, bare `deposium` prints offline help and exits. `--help` and
`--version` stay offline; unknown commands/options fail instead of opening a menu.
The startup wordmark appears once at menu entry, with a compact narrow-screen fallback.

## The home

`deposium` alone opens the home: the server, the key in use and its rights, the default
space and your credits. The logo moves while these are read. It stays still in CI, with
`NO_COLOR`, or with `DEPOSIUM_NO_ANIMATION=1`. A small terminal shows the text only.

## Choose an operation

| Group     | Entry    | What it does                                                              |
| --------- | -------- | ------------------------------------------------------------------------- |
| Documents | Ask      | Questions about the documents of a space, with their sources              |
| Documents | Search   | Passages of a space, without a written answer                             |
| Documents | Import   | Sends files or a whole folder: report, price, confirmation, progress      |
| Documents | My files | Your last 20 files, and whether they are indexed                          |
| Account   | API key  | What your key can do; use another one; list and revoke keys               |
| Account   | Settings | Language and default space                                                |
| More      | Explore  | Statistics, relations between names, general AI, server health, MCP tools |

## Import a folder

1. Choose `Import`. Walk through the folders, or paste a path. A file or folder dragged
   into the terminal works too.
2. Choose the space.
3. Read the report: what is ready, what will not be sent and why, the price and the time.
4. Confirm. Nothing is sent before.
5. Follow the two bars, upload then indexing. During the indexing, `Ctrl+C` is safe: the
   server continues without the terminal.

After a cut, import the same folder again: files already sent are not sent nor charged twice.

General AI does not read your documents. Use `Ask` for that.

## Search results — CLI 1.9.1+

Search shows retrieved passages with their file names, pages and physical file
IDs when supplied. This is retrieval, not a synthesized answer; choose Chat to ask
questions using your documents. After the result, the interactive menu returns.
`/exit` belongs to Chat; choose Exit in the main menu or press Ctrl+C to leave.

Human-readable search output shows up to 20 passages with excerpts. Larger fields
in generic object tables are abbreviated and columns fit the terminal. This only
bounds presentation: `deposium search <query> --space <id> --format json` prints all
the returned data. The count describes passages returned, not distinct
files or a proof that the whole corpus was searched.

The Tools entry is a technical reference for building MCP/API integrations, not an
execution menu. Inspecting an entry shows its purpose and input schema without
calling it. For everyday document work, use Search or Chat.

## Reading results and errors

The terminal unwraps bounded MCP content envelopes before displaying business data.
Two response blocks do not mean two matching documents. Corpus values are labeled; missing values are not invented.
`--format json` prints the data alone since CLI 2.0.0; `deposium call <tool> --raw`
keeps the complete MCP answer.
`space list --format json` and `corpus stats --format json` omit progress banners.

When an operation fails, check the selected space, credentials and required
permissions. Returning to the menu does not log you out. Chat history exists only
in the running process; a new chat or a real space change starts fresh context.

CLI **1.8.0+** adds [Settings](../commands/settings.md): saved FR/EN/automatic
language, an authorized default space shared by scoped commands, and effective
configuration in Health. `--lang fr|en` overrides this invocation only. Chat uses
the effective language by default; original server text and technical identifiers
are preserved. CLI 1.9.0 adds live `/` completion as described below. See the
[qualification and limitations](qualification.md) for the exact tested surface.

For complete tool reference and raw input schemas, see the [Tools guide](../commands/tools.md).

## Comfortable menus and chat commands — CLI 1.9.0+

Feature menus show all their entries when the terminal has room, including the
Advanced and Settings submenus. Icons on the main menu complement text labels;
no action depends on recognizing an icon. Menus stop at the first/last item
rather than wrapping unexpectedly. Space, source and tool catalogues show up to
15 items at a time, reduced on shorter terminals; arrow keys reach the rest.

In Chat, type `/` at the beginning of the input to see local commands immediately.
Type more letters to filter them (for example `/sp` for spaces or `/so` for sources).

| Key       | Action                                                                                   |
| --------- | ---------------------------------------------------------------------------------------- |
| Up / Down | Select a suggestion; no request is sent.                                                 |
| Tab       | Complete the selected command in the input without running it.                           |
| Enter     | Run the selected suggestion, or submit the text when no suggestion is visible.           |
| Escape    | Hide suggestions while preserving the input. Editing the text enables suggestions again. |

An exact command is preferred over longer matches: `/source` reads one citation,
whereas `/sources` lists sources. After a space, arguments stay untouched:
`/source 2` and `/space <id>` still work. A slash inside an ordinary question does
not open the menu. Unknown slash commands remain local errors, never model questions.
Bracketed multiline paste is kept in the input until you explicitly press Enter.
Pasted tabs/line breaks become spaces without changing word order. Paste does
not select a completion: a pasted partial command stays a partial command.

In scripts, CI and `TERM=dumb`, the standard input prompt remains available;
enter `/` then press Enter for the existing command picker. Suggestions do not
fetch a catalogue, call a model, change the selected space or persist a setting.
