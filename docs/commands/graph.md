# Graph Command

The `graph` command explores the entities found in your documents and the relations
between them. It works in the spaces shared with you too.

## Usage

```bash
deposium graph <command> [options]
```

Give an entity by its name or its ID. When several entities carry the same name, the
command says which one it read and lists the IDs of the others. An unknown entity is an
error (exit code 1).

Every command takes:

- `-s, --space <id>`: Space ID or name.
- `-f, --format <type>`: `table` (default) or `json`. JSON holds every field the server
  returns.

## Subcommands

### `search`

Find entities whose name contains a text. The server returns at most 20 entities.

```bash
deposium graph search irrigation --space Garden
```

### `neighbors`

List the relations around an entity.

```bash
deposium graph neighbors "Drip irrigation" --type uses,causes
```

- `-k, --hops <number>`: Distance from the entity, 1 to 3 (default: `1`).
- `--type <types>`: Only these relation types, separated by commas. The distance is then 1.

The output says when the server holds more relations than it returned. `khop` is an alias.

### `path`

Find the shortest paths between two entities.

```bash
deposium graph path "Drip irrigation" "Water cost" --max-hops 4
```

- `--max-hops <number>`: Longest path searched, 1 to 10 (default: `5`).

Each path is one line. The arrows follow the direction of the stored relations:

```text
Drip irrigation —[uses]→ Pump ←[increases]— Water cost
```

`variable-path` is an alias.

### `chain`

Follow causes and effects from an entity.

```bash
deposium graph chain "Drought" --max-hops 3
```

- `--max-hops <number>`: Longest chain, 1 to 10 (default: `3`).
- `--type <types>`: Follow only these relation types, separated by commas.

### `rank`

Rank the most central entities of a space.

```bash
deposium graph rank --by betweenness --limit 5
```

- `--by <measure>`: `closeness` (default) for the entities nearest to all others,
  `betweenness` for the entities that link groups together.
- `--limit <number>`: Entities listed, 1 to 100 (default: `10`).

### `components`

List the groups of entities linked together by any chain of relations. A group is not a
topic.

```bash
deposium graph components --space Garden
```

- `--limit <number>`: Groups listed, 1 to 100 (default: `20`).

## Removed in 3.0.0

| Before                                    | Now                                  |
| ----------------------------------------- | ------------------------------------ |
| `graph analyze <node-id>`                 | `graph rank` and `graph neighbors`   |
| `graph multihop --source-pattern <x>`     | `graph chain <x>` or `graph path`    |
| `search --limit`, `components --min-size` | No replacement: the server sets them |
