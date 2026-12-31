# MCP server (prototype)

This program lets an AI assistant build, simulate and export AnalogCompSim circuits. It uses the [Model Context Protocol](https://modelcontextprotocol.io) (MCP), and it runs on your own computer: your AI app starts it and talks to it directly. It works without the AnalogCompSim window, on the same engine and the same `.acsim` files as the app.

It is a prototype. The tools and their names can still change, and it is not on npm yet.

## Set it up

You need Node.js 22.12 or later. Build the server from the source, with [Emscripten](https://emscripten.org/) for the engine:

```sh
npm ci
npm run build:engine
npm run build:mcp
```

This makes one file, `build/mcp/server.mjs`, which can be moved anywhere. Its only argument is the folder for your circuits, which must exist.

**Claude Code**

```sh
claude mcp add analogcompsim -- node /full/path/to/server.mjs /full/path/to/circuits
```

**Claude Desktop:** choose **Settings**, **Developer**, **Edit Config**, add this to `claude_desktop_config.json`, and restart the app. If it cannot find `node`, give the full path that `which node` prints. The [MCP guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers) has more detail.

```json
{
  "mcpServers": {
    "analogcompsim": {
      "command": "node",
      "args": ["/full/path/to/server.mjs", "/full/path/to/circuits"]
    }
  }
}
```

Then ask for a circuit, for example: "Make a copy of the FitzHugh-Nagumo example that spikes at 10 Hz with a constant stimulus, and check how far part tolerances move the rate."

## Tools

| Tool | What it does | Writes a file |
| --- | --- | --- |
| `list_blocks` | Block equations, settings, limits and scaling rules | No |
| `list_circuits` | Files in your folder, and the supplied examples | No |
| `read_circuit` | What a circuit holds, whether it runs, and notes about its board | No |
| `create_circuit` | A new block diagram, placed automatically | Yes |
| `edit_circuit` | Adds, removes, connects and changes blocks, in place or in a copy | Yes |
| `simulate_circuit` | Runs a circuit and measures its signals | No |
| `export_circuit` | EasyEDA schematic, or the parts list as CSV | Yes |

A simulation returns the lowest, highest, mean and final voltage, the frequency, a count of rises (such as spikes) and the settling time, for the ideal equations and for the component circuit, with the error between them. It warns when any block goes beyond ±10 V. It can try other values, part sets, temperatures and noise without changing the file.

## What it can reach

- It reads and writes only inside the folder that you name, and refuses paths and links that lead out of it. It writes only `.acsim`, `.json` and `.csv` files.
- It replaces a file only when told to, except that `edit_circuit` changes the circuit that it is given. Your AI app may ask you before it calls a tool.
- The server itself sends nothing over the network. **Your AI app does:** whatever the tools return, including the content of your circuits, goes to the AI service that you use, under that service's privacy policy.

## Limits

- A circuit that is open in AnalogCompSim does not change on the screen. Open the file again after an edit. If you save the open one instead, it replaces the edit.
- Only block diagrams can be created. In a circuit that is drawn part by part, the values can be changed, but not the wiring.
- Automatic placement suits small diagrams. In larger ones, wires can run over blocks, so expect to move some.
- A run lasts at most 20 s of circuit time, and only its last 2 s are measured.
- Pictures and animations come from the app.

The code is in `src/`, and `test/` drives the built server through a real MCP client.
