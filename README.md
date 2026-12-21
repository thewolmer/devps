# devps

A terminal UI (built with [OpenTUI](https://github.com/anomalyco/opentui)) that lists every dev process you have running (Expo, Metro, Next, Vite, Bun/Node APIs, turbo tasks, Python servers, Postgres/Redis, ...) in one place, and lets you kill them.

```
bun install
bun start            # or: bun link, then run `devps` from anywhere
```

## Keys

| key | action |
| --- | --- |
| `↑` `↓` / `j` `k` | move |
| `space` | select / unselect (moves down) |
| `a` | select all visible (again to clear) |
| `x` / `d` / `delete` | kill selected (or the row under the cursor) — SIGTERM, then SIGKILL after 3s |
| `X` | force kill (SIGKILL right away) |
| `o` | open `http://localhost:<port>` in the browser |
| `/` | filter by name, folder, port or pid (`esc` clears) |
| `r` | refresh now (auto every 2s) |
| `q` / `ctrl+c` | quit |

## How it decides what to show

- Reads `ps` (your user only) and `lsof` (listening TCP ports, working directories).
- Shows known dev tools (see `PATTERNS` in `src/procs.ts`), any node/bun/deno process, and anything listening on a port from inside a project folder.
- Hides system/GUI app processes, coding agents (claude, codex, opencode...), language servers, MCP servers and devps itself.
- Wrapper chains like `pnpm run dev → sh -c → node next dev → next-server` become one row. Killing a row kills the whole chain and everything under it.
- Orchestrators (turbo, concurrently, nx...) show their tasks as a tree, so you can kill one task or the whole thing.

To recognise a new tool, add a line to `PATTERNS` in `src/procs.ts`.
