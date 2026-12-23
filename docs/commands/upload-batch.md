# Upload Batch Command

The `upload-batch` command uploads multiple files to Deposium efficiently.

It uses the same auth + URL resolution as every other command:
`DEPOSIUM_API_KEY` / `DEPOSIUM_URL` env vars, then the config file
(`~/.deposium/credentials` for the key, `~/.deposium/config.json` for
the URL), then an interactive prompt for the key on first run.

## Usage

```bash
deposium upload-batch <pattern> [options]
```

## Arguments

- `pattern`: Glob pattern to match files (e.g., `./docs/*.pdf`, `src/**/*.ts`).

## Options

- `-s, --space <id>`: Target space, by ID or name. `--space-id` still works.
- `--folder-id <id>`: Target folder ID within the space.
- With a wildcard, links to files outside the named folder are skipped. Name such a file explicitly to upload it.
- `--dry-run`: Show files found and estimated cost without uploading.

## Examples

```bash
# Upload all PDFs in the docs folder to a specific space
deposium upload-batch "./docs/*.pdf" --space Contracts

# Dry run to check what would be uploaded
deposium upload-batch ./**/*.md --dry-run
```
