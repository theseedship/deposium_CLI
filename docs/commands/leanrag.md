> Revision: 15/02/2025

# LeanRAG Command

The `leanrag` command group provides optimized retrieval, aggregation, and analysis commands implementing the LeanRAG pattern.

## Usage

```bash
deposium leanrag [command] [options]
```

## Subcommands

### `retrieve`

Performs an optimized retrieval.

```bash
deposium leanrag retrieve <query> [options]
```

**Arguments:**

- `query`: The search query text.

**Options:**

- `-t, --tenant <id>`: Tenant ID (defaults to config).
- `-s, --space <id>`: Space ID (defaults to config).
- `-k, --top-k <number>`: Maximum number of anchor entities (default: 10).
- `-f, --format <type>`: Output format (json|table|markdown).
- `--silent`: Suppress progress messages.

### `aggregate`

Groups the entities of a space into semantic clusters. It changes the space's
index, so the API key needs the `write` scope.

```bash
deposium leanrag aggregate [options]
```

**Options:**

- `-t, --tenant <id>`: Tenant ID.
- `-s, --space <id>`: Space ID.
- `--min-cluster-size <number>`: Minimum entities per cluster.
- `--force-rebuild`: Rebuild existing clusters.
- `-f, --format <type>`: Output format (json|table|markdown).
- `--silent`: Suppress progress messages.

### `analyze`

Analyzes the LeanRAG index of a space.

```bash
deposium leanrag analyze [options]
```

**Options:**

- `-t, --tenant <id>`: Tenant ID.
- `-s, --space <id>`: Space ID.
- `-f, --format <type>`: Output format (json|table|markdown).
- `--silent`: Suppress progress messages.
