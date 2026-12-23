# Ask Command

Ask one question about the documents of a space, and return to the shell. For a
conversation with follow-up questions, use [`chat`](chat.md).

```bash
deposium ask "What is the termination notice?" --space Contracts
deposium ask "What is the termination notice?" --space Contracts --format json
```

## Options

- `-s, --space <id>`: Space ID or name (default: your saved default space).
- `-f, --format <type>`: `text` (default) or `json`.
- `--verbose`: Show all verification notes after the answer (text only).

## JSON output

```json
{
  "answer": "The notice is three months. [📄 CITATION 1]",
  "sources": [{ "citation_id": 1, "document_name": "lease.pdf", "page": 4, "snippet": "…" }],
  "space_id": "7a6af433-ac1d-4c76-ac99-ebc8c26d1fc6"
}
```

The command exits with code 1, and prints nothing on stdout, when the answer is
blocked, incomplete, or needs a choice from you. It never prints half an answer as
if it were complete.

The text output appears as it is written, so a part of the answer can already be on
stdout when the server fails. The command then says so on stderr and exits with code 1.
