# Call Command

Call one MCP tool and print its result as JSON. It gives scripts the tools that AI
assistants use through the Deposium MCP server.

```bash
deposium tools                             # list the tools
deposium tools --show deposium_documents   # read the arguments of one tool
deposium call deposium_documents --args '{"operation":"list","space_id":"YOUR_SPACE_ID"}'
```

## Options

- `-a, --args <json>`: Tool arguments, as a JSON object. `@file.json` reads a file and
  `-` reads standard input, which avoids shell quoting.
- `-f, --format <type>`: `json` (default), `table` or `markdown`.
- `--raw`: Print the complete MCP answer, with its content blocks and resources.

```bash
jq -n --arg q "l'eau" '{query: $q, limit: 5}' | deposium call deposium_search --args -
```

A tool that fails exits with code 1. A partial result prints a warning on stderr. The
server checks your rights on each call, and a tool that writes really writes.

When the answer is lost (HTTP 502, 503 or 504), only the usual reading tools, such as
`deposium_search`, are called again. Any other tool may have run: check before you repeat it.
