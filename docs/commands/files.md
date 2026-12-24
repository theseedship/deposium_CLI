> Revision: 2026-12-24

# Files Command

The `files` command manages individual documents and files inside Deposium —
uploading, following the indexing, listing, inspecting, validating, and deleting.

## Usage

```bash
deposium files [subcommand] [options]
```

## Subcommands

### `upload <paths...>` (alias: `add`)

Send files, whole folders or patterns.

```bash
deposium files upload report.pdf --space Contracts
deposium files upload ./archive --space Contracts --dry-run    # files and price, nothing sent
deposium files upload ./archive --space Contracts --max-cost 20
deposium files upload ./archive --space Contracts --wait       # until a search finds them
```

**To continue after a cut, run the same command again.** Files already sent are
not sent twice. During the upload, the CLI waits and tries again by itself for
several minutes. After a cut, it first asks the server which files it kept. A file
is never stored twice, nor charged twice, even if the server was still storing it.

An older self-hosted server cannot answer that question. The CLI then compares the
names and sizes of your documents, until two minutes pass without a new one.

- It sends 10 files at a time, one batch after the other, up to 10 MB per file.
- Accepted formats, the same as in the app: `.pdf`, `.txt`, `.md`, `.markdown`, `.docx`,
  `.pptx`, `.odp`, `.xlsx` and `.ods`. `deposium files formats` lists them, and says what
  to do with the others.
- A report comes first: what is ready by format, what will not be sent and why, the price,
  the credits left and the time to expect. `--dry-run` stops there.
- A file that opens only with a password, a damaged PDF, or an Office file whose content
  does not match its extension is left out: it is not charged.
- A broken link, or a file you may not read, is left out and named. The others are sent,
  and the exit code is 1.
- `node_modules` folders are left out. To send one, name it: `files upload ./node_modules`.
- The time is an estimate. The CLI learns it from the uploads you waited for with `--wait`.
- A folder gives its files in these formats, subfolders included. The subfolders are not
  recreated in Deposium.
- Your API key needs the `write` scope to send and `delete` to use `files rm`.
- Files are charged by page, by the server. The upload stops when your credits
  run out: add some, then run the command again.
- The list of files sent is kept in `~/.deposium/uploads/`, one per destination.
  An edited file, or one you deleted from Deposium, is sent again.

**Options:**

- `-s, --space <id>` — Space ID or name. Without it: your default space, if you saved one
- `--personal` — Send to your personal files, not to the default space
- `--folder-id <id>` — Target folder ID within the space
- `--max-cost <euros>` — Stop before spending more than this
- `--dry-run` — Show the files and the price without sending
- `--resend` — Send again files already sent from this computer
- `--wait` — Wait until the files are indexed and a search finds them
- `--wait-timeout <minutes>` — Stop waiting after this time (default 60)
- `-y, --yes` — Skip the confirmation, asked for more than 10 files. A script needs `--yes` or `--max-cost`
- `-f, --format <type>` — `text` (default) or `json`

The exit code is 1 when a file was refused or not sent. With `--format json`, the
result has `sent`, `already_sent`, `failed`, `not_sent`, `skipped`, `stopped`,
`pages` and `cost_cents`.

**Waiting for the indexing.** A file can be searched once it is indexed. With `--wait`,
the command ends when every file is ready, those sent earlier included. The exit code
is 1 when a file could not be indexed, or was not ready in time. The JSON result then
has `indexing`, with the state of each file.

- Ctrl+C stops the wait, not the indexing. Run the same command again to continue to wait.
- If automatic indexing is off for your account, the command says so and does not wait.

### `status <ids...>`

Say whether files are indexed, several at once, in one request for 500 files.

```bash
deposium files status 2459 2460
deposium files status 2459 2460 --wait && deposium search "termination clause"
deposium files upload ./archive --yes --format json | jq -r '.sent[].file_id' \
  | xargs deposium files status --wait
```

| State           | JSON       | Meaning                                                    |
| --------------- | ---------- | ---------------------------------------------------------- |
| `waiting`       | `waiting`  | Stored. Its indexing has not started                       |
| `being indexed` | `indexing` | Being indexed                                              |
| `ready`         | `ready`    | A search finds it                                          |
| `failed`        | `failed`   | Not indexed. `doc_status` in the JSON gives the exact step |

**Options:** `--wait`, `--wait-timeout <minutes>` and `-f, --format <type>` (`table`,
`json` or `markdown`).

The exit code is 1 when an ID is not one of your files. With `--wait`, it is 0 only when
every file is ready. This command needs a server that knows it: `app.deposium.ai` does.

### `list` (alias: `ls`)

List documents accessible to your API key.

```bash
deposium files list                                    # your own uploads
deposium files list --space Contracts                  # filter by space
deposium files list --limit 20 --offset 40 --silent    # paginated
deposium files ls --format json --silent | jq '.[].id' # pipe IDs
```

**Options:**

- `-s, --space <id>` — Space ID or name
- `--limit <number>` — Page size (server default 50)
- `--offset <number>` — Pagination offset (default 0)
- `-f, --format <type>` — `json`, `table` (default), `markdown`
- `--silent` — Suppress progress messages

**Output fields** (one row per document):

| Field        | Description                                     |
| ------------ | ----------------------------------------------- |
| `id`         | Numeric document ID (used by other subcommands) |
| `file_name`  | Original file name                              |
| `mime_type`  | MIME type (e.g. `application/pdf`)              |
| `size`       | Bytes                                           |
| `doc_type`   | `document` or `connector` (live data source)    |
| `doc_status` | `ready`, `completed`, `processing`, `failed`    |
| `num_pages`  | Page count (PDFs)                               |
| `space_id`   | UUID of containing space, or `null`             |
| `folder_id`  | UUID of containing folder                       |
| `created_at` | ISO timestamp                                   |

### `show <id>` (alias: `info`)

Show full details of a specific document.

```bash
deposium files show 2459
deposium files info 2459 --format json
```

In addition to the list fields, `show` returns:

- `s3_path`, `bucket_name`, `bucket_path` — storage location (if not a connector)
- `file_infos` — connector config (for connector documents)
- `_access` — `{ type, can_edit, can_delete }` — what your key can do with it

### `check <id>` (alias: `validate`)

Print an integrity/indexation summary for a document. Fetches the document
via `GET /api/v1/documents/:id` (the same endpoint as `show`) and returns
`id`, `file_name`, `doc_status`, `search_enabled`, `num_pages`, `mime_type`,
and `size`. Output defaults to `json`.

```bash
deposium files check 2459
deposium files validate 2459 --format table
```

Uses the same REST endpoint as `show`, so it works with any valid CLI API
key — no MCP layer involved.

### `rm <ids...>` (alias: `delete`)

Delete documents. Asks for confirmation by default.

```bash
deposium files rm 2459                    # interactive (shows preview + prompt)
deposium files rm 2459 2460 2461 --yes    # skip prompt (e.g. in scripts)
```

**Options:**

- `-y, --yes` — Skip confirmation prompt. The deletion cannot be undone: check the IDs
- `--silent` — Suppress success messages

If one deletion fails, the others are still done. The command then names the
documents that remain and exits with code 1.

## What's not yet supported

- `files download <id>` — the underlying `GET /api/download/file/:id`
  endpoint requires session-based auth (HttpOnly cookie), not API keys.
  Use the web UI for now or open a feature request to add API-key auth
  on that endpoint.
- `files move <id> --space <new-id>` — server doesn't expose a move
  operation. Document → space mapping is currently rebuilt server-side
  via `update_spaces` MCP tools (admin-only).

## JSON output and scope

`list`, `show`, and `check` emit one JSON value when `--format json` is selected
(case-insensitive), without progress text or an extra `--silent` flag. An empty
list is `[]`. Authentication failures go to stderr and exit with code 1 without
prompting for credentials; run `deposium auth login` separately.

Without `--space`, `files list` lists your own uploads. To inspect documents
available through a space, including references to existing files, pass its name or
ID explicitly. This is not a combined inventory of all accessible spaces.

## See also

- [`space`](space.md) — List and manage workspaces
- [`search`](search.md) — Full-text/semantic search across documents
