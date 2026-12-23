# Corpus Command

The `corpus` command counts the documents of a space, judges a few extracts and shows when
its files were added. It works in the spaces shared with you too.

## Usage

```bash
deposium corpus <command> [options]
```

Every command takes:

- `-s, --space <id>`: Space ID or name.
- `-f, --format <type>`: `table` (default) or `json`.

## Subcommands

### `stats`

Count the documents of a space and check they are indexed.

```bash
deposium corpus stats --space Garden
```

JSON fields: `total_documents`, `indexed_documents`, `indexed_passages`,
`connector_files` and `index_status`. A count the server did not measure is `null`.

### `evaluate`

Let a model judge a few extracts of a space.

```bash
deposium corpus evaluate --space Garden
```

The model reads at most five extracts, for one query the server chooses. The table shows
that query as `judged_for`. A low score can mean that the query fits the space badly, not
that the documents are poor. In JSON, `evaluation_basis` holds the method and its limits.

### `freshness`

Show when the files of a space were added to Deposium.

```bash
deposium corpus freshness --space Garden
```

JSON fields: `files`, `oldest_added`, `newest_added`, `median_age_days` and
`added_last_30_days`. These are the dates the files were added, not the dates their
content was written.

## Removed in 3.0.0

| Before                 | Now                                                             |
| ---------------------- | --------------------------------------------------------------- |
| `corpus improve`       | `corpus evaluate`, which includes recommendations               |
| `corpus eval-snapshot` | `corpus stats` or `corpus evaluate`. It only counted RSS feeds  |
| `corpus drift`         | Nothing. The server returned a fixed score and measured nothing |
