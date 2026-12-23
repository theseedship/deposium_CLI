> Revision: 15/02/2025

# Query History Command

Query-retention `cleanup` is server-internal and unavailable with a public CLI user key. From CLI 1.6.1 it is hidden from help and refused locally; read/export commands retain their own server permission checks.

The `query-history` (or `qh`) command group tracks and analyzes user query performance and history.

## Usage

```bash
deposium query-history [command] [options]
# Alias
deposium qh [command] [options]
```

## Subcommands

### `log`

Log a query to the history tracking system manually.

```bash
deposium query-history log <query> [options]
```

**Arguments:**

- `query`: The query text to log.

**Options:**

- `-t, --tenant <id>`: Tenant ID (default: the tenant of your API key).
- `--tool <name>`: Tool that ran the query (default: `manual`).
- `--results <number>`: Number of results returned.
- `--latency <ms>`: Query latency in milliseconds (default: 0).
- `-f, --format <type>`: Output format (json|table|markdown).

### `export`

Export the history to a Parquet file on the server and show its location. The CLI does not write a local file.

```bash
deposium query-history export [options]
```

**Options:**

- `-t, --tenant <id>`: Tenant ID (default: the tenant of your API key).
- `--include-results`: Include the query results.
- `--time-range <range>`: Hours or days, e.g. `24h` or `7d` (default: `24h`).
- `-f, --format <type>`: Output format.

### `retrieve`

Retrieve recent query history.

```bash
deposium query-history retrieve [options]
```

**Options:**

- `-t, --tenant <id>`: Tenant ID (default: the tenant of your API key).
- `--limit <number>`: Number of queries to retrieve (default: 50).
- `--time-range <range>`: Only recent queries, e.g. `24h` or `7d`.
- `--query-type <type>`: Filter by query type.
- `-f, --format <type>`: Output format.

### `stats`

Get statistics on query history (e.g., query counts, average latency).

```bash
deposium query-history stats [options]
```

**Options:**

- `-t, --tenant <id>`: Tenant ID (default: the tenant of your API key).
- `--period <period>`: `hour`, `day` (default), `week` or `month`.
- `--group-by <fields>`: Comma-separated: `user`, `tool`, `type`, `status`.
- `-f, --format <type>`: Output format.

### `cleanup`

Cleanup old query history entries.

```bash
deposium query-history cleanup [options]
```

**Options:**

- `--older-than <days>`: Delete queries older than N days (default: 90).
- `--confirm`: Skip confirmation prompt.
- `-f, --format <type>`: Output format.
