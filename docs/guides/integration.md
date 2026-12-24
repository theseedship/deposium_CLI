# Use Deposium from an application

There are three ways in. They reach the same documents with the same API key.

| You are building…                                  | Use                                   |
| :------------------------------------------------- | :------------------------------------ |
| An AI assistant (Claude, Cursor, your own agent)   | The **MCP server**, or `deposium mcp` |
| A shell script, a cron job, a CI step, a local app | The **CLI**, with `--format json`     |
| A Node.js application                              | The **SDK** included in this package  |

## MCP server

The assistant picks the tools itself. Connect it to `https://mcp.deposium.ai/mcp`, for
example with Claude Code:

```bash
claude mcp add --transport http deposium https://mcp.deposium.ai/mcp \
  --header "Authorization: Bearer YOUR_API_KEY"
```

If the assistant only starts local programs, or to keep the key out of its configuration,
let the CLI relay the messages with the key you saved:

```bash
claude mcp add deposium -- deposium mcp
```

See [the mcp command](../commands/mcp.md) for the other assistants and for read-only keys.

## CLI

```bash
export DEPOSIUM_API_KEY=...    # no login needed

deposium ask "What is the termination notice?" --space Contracts --format json | jq -r .answer
deposium search "termination" --space Contracts --format json | jq '.documents | length'
deposium corpus stats --space Contracts --format json | jq .total_documents
deposium call deposium_documents --args '{"operation":"count","space_id":"YOUR_SPACE_ID"}'
```

What a program can rely on:

- With `--format json`, stdout holds one JSON value: the data, without the MCP envelope.
- Messages, warnings and errors go to stderr.
- The exit code is 0 on success and 1 on failure, including when a tool reports one. It is
  130 after Ctrl+C and 143 after `SIGTERM`.
- A request that changes something is sent once. If its answer is lost, the command fails
  and says that the action may be done: check before you run it again.
- With `DEPOSIUM_API_KEY` set and `--format json`, nothing waits for an answer in the terminal.

Pass each argument separately (`execFile`, `subprocess.run([...])`) rather than building
a shell command from text you received.

## SDK

```typescript
import { MCPClient, toolAnswer } from '@deposium/cli';

const client = new MCPClient('https://app.deposium.ai', process.env.DEPOSIUM_API_KEY!);
const result = await client.callTool('deposium_search', { query: 'termination', limit: 5 });
if (result.isError) throw new Error('Search failed');
const found = toolAnswer(result.content); // the data, without the MCP envelope
```

Keep the key on your server. A key placed in a web page can be read by its visitors.
