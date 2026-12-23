> Revision: 2026-11-09

# Search Command

The `search` command finds passages in the documents of a space, including a space
shared with you. For an answer written from those passages, use [`ask`](ask.md).

## Usage

```bash
deposium search <query> [options]
```

## Options

- `-s, --space <id>`: Space ID or name (default: your saved default space). One is required.
- `-k, --top-k <number>`: Number of results (default: 10).
- `--vector`: Search by meaning only.
- `--fts`: Search by keywords only. Without either flag, the search combines both.
- `-f, --format <type>`: Output format: `json`, `table`, or `markdown` (default: `table`).
- `--silent`: Suppress progress messages.

With `--format json`, stdout contains only the result JSON, including when progress
was not explicitly silenced. Warnings and errors remain on stderr. An absent space
fails explicitly instead of sending a fabricated `default` ID to the server.
Format names are case-insensitive. JSON mode never prompts for credentials: if
authentication is needed, run `deposium auth login` separately, then retry.

## Examples

```bash
# By meaning and keywords
deposium search "machine learning" --space Research

# By meaning only
deposium search "deep neural networks" --vector --space Research --top-k 20

# By keywords only
deposium search "neural network training" --fts --space Research
```
