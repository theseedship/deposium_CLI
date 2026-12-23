# MCP Command

Connect an AI assistant (Claude Desktop, Claude Code, Cursor, your own agent) to Deposium
with the key saved by `deposium auth login`. The key does not appear in the configuration
of the assistant.

```bash
deposium auth login
deposium mcp        # in a terminal: checks the connection and prints the setup
```

Claude Code:

```bash
claude mcp add deposium -- deposium mcp
```

Claude Desktop, Cursor and others, in their MCP configuration file:

```json
{
  "mcpServers": {
    "deposium": { "command": "deposium", "args": ["mcp"] }
  }
}
```

If the application does not find `deposium`, give the full path that `which deposium` (or
`where deposium` on Windows) prints.

The assistant gets what the Deposium MCP server offers: its tools, its instructions, its
resources and its prompts. The command relays messages and changes nothing in them.

## What the assistant can do

Everything your key allows, changes and deletions included. For a read-only assistant,
create a separate key and give it in the configuration. It replaces the saved key:

```bash
deposium api-keys create --name assistant --scopes read
```

```json
{
  "mcpServers": {
    "deposium": {
      "command": "deposium",
      "args": ["mcp"],
      "env": { "DEPOSIUM_API_KEY": "YOUR_READ_ONLY_KEY" }
    }
  }
}
```

## Options

- `--url <address>`: MCP server address. The default is `https://mcp.deposium.ai/mcp`. A
  self-hosted Deposium needs this option, and `DEPOSIUM_URL` for the app. The first time,
  run the command in a terminal to approve sending your saved key to that address.

## With or without the CLI

An assistant that accepts a remote MCP server can also
[connect to it directly](../guides/integration.md#mcp-server), with the key in its own
configuration. Use `deposium mcp` when the assistant only starts local programs, or to
keep the key out of its files.

## If it does not work

Run `deposium mcp` in a terminal: it reports a missing or refused key. When an assistant
starts the command, messages go to stderr, which most assistants keep in their MCP logs.
