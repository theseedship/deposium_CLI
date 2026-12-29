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
- `--on-ambiguous <mode>`: what to do when the server asks a question before it answers:
  `prompt`, `fail`, `dump` or `pick-first`, as in [`chat`](../guides/on-ambiguous-flag.md).
  The default is `prompt` in a terminal, `fail` otherwise. With `--format json` the default
  is `fail`, and `prompt` is refused.

When the server asks to read all the documents, `pick-first` runs a quick search instead.
Only a terminal can confirm the full reading.

## JSON output

```json
{
  "answer": "The notice is three months. [📄 CITATION 1]",
  "sources": [{ "citation_id": 1, "document_name": "lease.pdf", "page": 4, "snippet": "…" }],
  "verification": {
    "needs_review": true,
    "notes": [{ "severity": "high", "type": "amount_mismatch", "text": "Amount not found" }],
    "recommendations": []
  },
  "space_id": "7a6af433-ac1d-4c76-ac99-ebc8c26d1fc6"
}
```

`verification` is what the server's own check says of the answer. When `needs_review` is
true, read the sources before you use the answer; a warning also goes to stderr, and the
exit code stays 0. The field is absent when the server did not check the answer.

The command exits with code 1, and prints nothing on stdout, when the answer is
blocked, incomplete, or stops on a question (see `--on-ambiguous`; `dump` prints the
question and exits with code 0). It never prints half an answer as if it were complete.

In a terminal, the text output appears as it is written, then is written again with its
Markdown formatted and its references shortened to `[7]`. A long answer is formatted block
by block as it arrives; only a single block taller than the screen stays as it came. In a
file or a pipe, it is written once, in its final version. In both cases, a part of the
answer can be on stdout when the server fails. The command then says so on stderr and
exits with code 1.
