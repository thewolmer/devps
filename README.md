<div align="center">

# devps

**Every dev server you have running, in one place. Select with space, kill with x.**

A terminal UI for the `localhost:3000 is already in use` moments.

[![CI](https://github.com/thewolmer/devps/actions/workflows/ci.yml/badge.svg)](https://github.com/thewolmer/devps/actions/workflows/ci.yml)
![Bun](https://img.shields.io/badge/runtime-bun-fbf0df?logo=bun&logoColor=black)
![OpenTUI](https://img.shields.io/badge/built%20with-OpenTUI-7aa2f7)
![macOS](https://img.shields.io/badge/platform-macOS-lightgrey)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

</div>

```
 devps  11 running · 9 ports  · 2 selected                                            updated 1s ago
 ───────────────────────────────────────────────────────────────────────────────────────────────────
       PID    KIND             PROJECT              PORTS        CPU    MEM     UP  COMMAND
   [ ] 41210  turbo            acme                 5 tasks     6.9%   951M    2h  turbo dev
   [ ] 41226  ├─ next          apps/web             3000        0.4%   143M    2h  next dev
 ▌ [x] 41231  ├─ expo          apps/mobile          8081        0.2%   112M    2h  expo start -c
   [x] 41229  ├─ bun           apps/api             8000        3.1%   235M    2h  bun --watch src/index.ts
   [ ] 41240  ├─ drizzle       packages/db          4983        0.0%    57M    2h  drizzle-kit studio
   [ ] 41244  └─ email         packages/email       3003        0.0%    96M    2h  email dev --port 3003
   [ ] 52117  vite             side-project         5173        0.1%    88M   14m  vite
   [ ] 52398  uvicorn          ml-service           8001        1.2%    64M    9m  uvicorn main:app --reload
   [ ] 60012  postgres         ~                    5432        0.0%    41M    3d  postgres -D /opt/homebrew/var/postgresql@16
 ╭─ expo · pid 41231 ──────────────────────────────────────────────────────────────────────────────╮
 │ node ~/code/acme/node_modules/.bin/expo start -c                                                │
 │ cwd   ~/code/acme/apps/mobile                                                                   │
 │ urls  http://localhost:8081                                                                     │
 │ kill  3 processes from pid 41219: 41219 41225 41231                                             │
 ╰─────────────────────────────────────────────────────────────────────────────────────────────────╯
 Kill 2 items (8 processes)? y yes  n no
```

## Why

Running a monorepo, an Expo app, a couple of APIs and a database means a pile of terminals, orphaned
servers that never shut down, and ports that stay taken. `devps` finds all of them, shows which
project each one belongs to and which ports it holds, and kills them cleanly, including all their
children.

## Features

- **Finds your dev stuff.** Expo, Metro, Next, Vite, Remix, Astro, Nuxt, SvelteKit, Storybook, Bun / Node / Deno
  servers, nodemon, tsx, Django, Flask, FastAPI/uvicorn, Rails, Go, Postgres, Redis, MySQL, Mongo, ngrok and
  more, plus anything listening on a port from inside a project folder.
- **Understands wrappers.** `pnpm run dev → sh -c → node next dev → next-server` is one row, not four.
- **Understands orchestrators.** turbo, concurrently, nx, run-p and Procfile runners show their tasks as a tree,
  so you can stop one Expo app without taking down the whole monorepo, or kill everything at once.
- **Kills cleanly.** SIGTERM to the whole process tree, then SIGKILL anything still alive after 3 seconds.
  `X` skips straight to SIGKILL.
- **Shows the useful stuff.** Project folder, listening ports, CPU, memory, uptime and the full command.
- **Leaves the rest alone.** System processes, GUI apps, coding agents (Claude Code, Codex, OpenCode...), language
  servers and MCP servers are hidden. It only ever lists processes owned by your user.
- **Live.** Refreshes every 2 seconds, and the cursor stays on its process when the list changes.

## Install & run

Works on macOS. Linux should work too (it only needs `ps` and `lsof`) but is untested.
Every option except the standalone binary needs [Bun](https://bun.sh):

```sh
curl -fsSL https://bun.sh/install | bash
```

### 1. Try it without installing

```sh
bunx github:thewolmer/devps
```

Downloads and runs devps from GitHub. Nothing stays on your PATH. bunx keeps the first copy it
downloads, so to get a newer version later, clear it first:

```sh
rm -rf /tmp/bunx-*-devps@github* && bunx github:thewolmer/devps
```

### 2. Install it as a `devps` command (recommended)

```sh
bun add -g github:thewolmer/devps
devps
```

This puts `devps` in `~/.bun/bin`, which the Bun installer already adds to your PATH.

```sh
bun remove -g devps && bun add -g github:thewolmer/devps   # update to the latest version
bun remove -g devps                                        # uninstall
```

(Running `bun add -g` or `bun update -g` again keeps the version you first installed, so remove it first.)

> `devps: command not found`? Make sure your shell config (`~/.zshrc`, `~/.bashrc`) has:
>
> ```sh
> export BUN_INSTALL="$HOME/.bun"
> export PATH="$BUN_INSTALL/bin:$PATH"
> ```
>
> then open a new terminal or run `source ~/.zshrc`.

### 3. From a clone, linked (best if you want to hack on it)

```sh
git clone https://github.com/thewolmer/devps.git
cd devps
bun install
bun link
devps
```

`devps` now points at your clone, so your edits apply the next time you run it, with no reinstall.
`git pull && bun install` updates it, and `bun unlink` (inside the folder) removes the command.

### 4. From a clone, without installing anything globally

```sh
git clone https://github.com/thewolmer/devps.git
cd devps
bun install
bun start        # or: bun dev, which restarts on file changes
```

### 5. As a standalone binary (no Bun needed to run it)

```sh
git clone https://github.com/thewolmer/devps.git
cd devps
bun install
bun run build                       # writes dist/devps (about 70 MB, includes the Bun runtime)
sudo mv dist/devps /usr/local/bin/devps   # or any folder on your PATH (then no sudo)
devps
```

The binary is built for the machine you build it on. Copy it to other machines with the same OS and CPU.

### 6. A shell alias

Prefer a shorter word, or don't want a global install? Add one of these to `~/.zshrc` or `~/.bashrc`:

```sh
alias dp="devps"                                      # shorter name for an installed devps
alias devps="bun ~/path/to/devps/src/index.tsx"       # run a clone directly, no install
```

Then `source ~/.zshrc` (or open a new terminal).

## Keys

| Key | Action |
| --- | --- |
| `↑` `↓` / `j` `k` | Move |
| `space` | Select / unselect, then move down |
| `a` | Select all visible rows (press again to clear) |
| `x` / `d` / `delete` | Kill selected rows, or the row under the cursor |
| `X` | Force kill (SIGKILL immediately) |
| `o` | Open `http://localhost:<port>` in your browser |
| `/` | Filter by kind, folder, port, pid or command |
| `esc` | Clear filter, then selection |
| `r` | Refresh now |
| `g` / `G` | Jump to top / bottom |
| `q` / `ctrl+c` | Quit |

Every kill asks for confirmation and tells you how many processes it is about to stop.

## How it works

1. `ps` lists your processes with CPU, memory, uptime and arguments. `lsof` adds listening TCP ports and
   working directories.
2. Commands are cleaned up: `node /path/node_modules/.bin/vite --port 5173` becomes `vite --port 5173`, and
   `sh -c` wrappers are unwrapped.
3. Each process is classified as a known dev tool, an orchestrator, a database, a generic JS runtime, a wrapper
   (npm, pnpm, yarn, `sh -c`) or something to ignore.
4. Process trees are collapsed so each row is one thing you would think of as "a server". Killing a row kills
   the top of its chain and everything below it.

### Teach it a new tool

Add a line to `PATTERNS` in [`src/procs.ts`](src/procs.ts). Patterns match the cleaned-up command:

```ts
["my-tool", /^my-tool\s+dev/],               // a server
["my-runner", /^my-runner\b/, "orchestrator"], // shows its children as a tree
```

## Development

```sh
bun dev          # run with --watch
bun typecheck    # tsc --noEmit
bun run build    # standalone binary in dist/devps
```

Built with [OpenTUI](https://github.com/anomalyco/opentui) and React.

## License

[MIT](LICENSE)
