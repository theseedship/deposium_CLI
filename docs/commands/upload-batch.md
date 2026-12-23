# Upload Batch Command

`upload-batch` is the former name of [`files upload`](files.md#upload-paths-alias-add).
It still works in your scripts, and also continues after a cut.

```bash
deposium upload-batch <pattern> [--space <id or name>] [--folder-id <id>] [--dry-run] [--yes]
```

Two differences with `files upload`: it takes one pattern, and it ignores your
default space. Without `--space`, the files go to your personal files.
