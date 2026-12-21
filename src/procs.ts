import { homedir } from "node:os"
import { basename, relative } from "node:path"

const HOME = homedir()
const UID = process.getuid?.() ?? 0

export type Role = "server" | "orchestrator" | "db" | "runtime" | "wrapper" | "other"

export interface Proc {
  pid: number
  ppid: number
  cpu: number
  rssKb: number
  elapsed: number // seconds
  exe: string // full executable path
  args: string // raw argv
  cmd: string // cleaned, human-readable command
}

export interface ProcNode {
  /** Top of the process chain this row represents. Killing the row kills this pid's whole subtree. */
  head: number
  /** The process that best describes the row (e.g. `next dev` under `pnpm run dev`). */
  rep: number
  kind: string
  role: Role
  cmd: string
  args: string
  cwd: string
  ports: number[]
  pids: number[] // every pid in the head's subtree
  cpu: number
  rssKb: number
  elapsed: number
  children: ProcNode[]
}

export interface Snapshot {
  roots: ProcNode[]
  scannedAt: number
  procCount: number
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

type Pattern = [kind: string, re: RegExp, role?: Role]

// Matched against the cleaned command (node/python shims stripped, so `node .../.bin/next dev` -> `next dev`).
const PATTERNS: Pattern[] = [
  ["turbo", /^turbo\b/, "orchestrator"],
  ["nx", /^nx\s+(run|run-many|serve|dev|start)/, "orchestrator"],
  ["concurrently", /^concurrently\b/, "orchestrator"],
  ["run-p", /^(npm-run-all2?|run-p|run-s)\b/, "orchestrator"],
  ["procfile", /^(overmind|foreman|hivemind|honcho|mprocs|process-compose)\b/, "orchestrator"],
  ["expo", /^expo\s+(start|run)|@expo\/cli|expo\/bin\/cli/],
  ["metro", /react-native\s+start|^metro\b/],
  ["next", /^next\s+(dev|start)|^next-server|^next-router-worker/],
  ["vitest", /^vitest\b/],
  ["vite", /^vite\b/],
  ["remix", /^(remix|react-router)\s+(dev|vite:dev)/],
  ["astro", /^astro\s+(dev|preview)/],
  ["nuxt", /^nuxi?\s+dev/],
  ["svelte", /^svelte-kit\s+dev/],
  ["storybook", /^(storybook|start-storybook)\b/],
  ["webpack", /^webpack(-dev-server|\s+serve)/],
  ["react", /^react-scripts\s+start/],
  ["angular", /^ng\s+serve/],
  ["parcel", /^parcel\b/],
  ["gatsby", /^gatsby\s+develop/],
  ["drizzle", /^drizzle-kit\s+studio/],
  ["prisma", /^prisma\s+studio/],
  ["email", /^(email|react-email)\s+dev/],
  ["convex", /^convex\s+dev/],
  ["wrangler", /^wrangler\s+(dev|pages\s+dev)|^workerd\b/],
  ["firebase", /^firebase\s+emulators/],
  ["nest", /^nest\s+start/],
  ["nodemon", /^nodemon\b/],
  ["tsx", /^tsx\b/],
  ["ts-node", /^ts-node(-dev)?\b/],
  ["tsc", /^tsc\b.*(\s-w\b|--watch)/],
  ["tailwind", /^tailwindcss\b.*(\s-w\b|--watch)/],
  ["bun", /^bun\b.*(--hot|--watch)/],
  ["deno", /^deno\s+(run|task|serve)/],
  ["django", /manage\.py\s+runserver|django-admin\s+runserver/],
  ["flask", /\bflask\s+run/],
  ["fastapi", /^fastapi\s+(dev|run)/],
  ["uvicorn", /\buvicorn\b/],
  ["gunicorn", /\bgunicorn\b/],
  ["streamlit", /\bstreamlit\s+run/],
  ["jupyter", /\bjupyter(-lab|-notebook|\s+lab|\s+notebook)/],
  ["http", /-m\s+http\.server|^http-server\b|^serve\b/],
  ["rails", /\brails\s+(s|server)\b|\bpuma\b/],
  ["php", /artisan\s+serve|^php\s+-S/],
  ["go", /go-build.*\/exe\/|^go\s+run|^air\b/],
  ["hugo", /^hugo\s+server/],
  ["jekyll", /jekyll\s+serve/],
  ["postgres", /^postgres\b|^postmaster\b/, "db"],
  ["redis", /^redis-server\b/, "db"],
  ["mysql", /^mysqld\b/, "db"],
  ["mongo", /^mongod\b/, "db"],
  ["meili", /^meilisearch\b/, "db"],
  ["minio", /^minio\s+server/, "db"],
  ["ngrok", /^ngrok\b/],
  ["tunnel", /^cloudflared\s+tunnel/],
]

/** Interpreters whose first CLI-shim argument we strip to get a readable command. */
const SHIM_RUNTIMES = new Set(["node", "bun", "deno", "python", "python3", "Python", "ruby"])
/** Generic JS runtimes: shown even if we don't recognise what they run. */
const JS_RUNTIMES = new Set(["node", "bun", "deno"])
const WRAPPERS = /^(npm|pnpm|yarn|yarnpkg|npx|pnpx|bunx|corepack)\b|^bun\s+(run|x)\b/
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish"])
/** Coding agents and the like: never listed, and generic node children of them are hidden. */
const AGENTS = new Set([
  "claude", "codex", "opencode", "gemini", "copilot", "amp", "crush", "aider", "cursor-agent",
  "goose", "herdr", "herdr-app", "hc", "devps",
])
const TOOLING =
  /language-?server|tsserver|typingsInstaller|\blsp\b|lsp-proxy|eslint_d|prettierd|vscode|gitstatusd|node_repl|watchman|esbuild\s+--service|\bdaemon\b|modelcontextprotocol|mcp-server|\bmcp\b|-mcp\b|copilot|supermaven|codeium/i
const SYSTEM_PATHS = ["/System/", "/usr/libexec/", "/usr/sbin/", "/sbin/", "/usr/bin/", "/Library/Apple/", "/Applications/"]

function stripScript(name: string) {
  return name.replace(/\.(c|m)?js$/, "")
}

/** `sh -c "trap ...; next dev"` -> `next dev`, `node /x/node_modules/.bin/vite --port 3` -> `vite --port 3` */
export function cleanCommand(args: string): string {
  let s = args.trim()
  const first = s.split(/\s+/, 1)[0] ?? ""
  if (SHELLS.has(basename(first)) && /\s-c\s/.test(s)) {
    s = s.slice(s.indexOf(" -c ") + 4).trim()
    const lastTrap = s.lastIndexOf("INT; ")
    if (s.startsWith("trap ") && lastTrap !== -1) s = s.slice(lastTrap + 5).trim()
    s = s.replace(/^exec\s+/, "")
  }
  const tokens = s.split(/\s+/)
  const t0 = tokens[0] ?? ""
  if (SHIM_RUNTIMES.has(basename(t0)) || /^python3?(\.\d+)?$/.test(basename(t0))) {
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i]!
      if (t.startsWith("-")) continue
      if (t.includes("node_modules/") || t.includes("/bin/") || t.includes("/.bin/")) {
        tokens.splice(0, i + 1, stripScript(basename(t)))
      }
      break
    }
  }
  if (tokens[0]?.includes("/")) tokens[0] = basename(tokens[0])
  return tokens.join(" ").split(HOME).join("~")
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

async function run(cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  return out
}

function parseElapsed(s: string): number {
  // [[dd-]hh:]mm:ss
  let days = 0
  let rest = s
  if (rest.includes("-")) {
    const [d, r] = rest.split("-")
    days = Number(d)
    rest = r ?? ""
  }
  const parts = rest.split(":").map(Number)
  while (parts.length < 3) parts.unshift(0)
  const [h, m, sec] = parts as [number, number, number]
  return days * 86400 + h * 3600 + m * 60 + sec
}

async function listProcs(): Promise<Map<number, Proc>> {
  const uid = String(UID)
  const [stats, comms] = await Promise.all([
    run(["ps", "-axww", "-U", uid, "-o", "pid=,ppid=,%cpu=,rss=,etime=,args="]),
    run(["ps", "-axww", "-U", uid, "-o", "pid=,comm="]),
  ])
  const exes = new Map<number, string>()
  for (const line of comms.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(.*)$/)
    if (m) exes.set(Number(m[1]), m[2]!.trim())
  }
  const procs = new Map<number, Proc>()
  for (const line of stats.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.*)$/)
    if (!m) continue
    const pid = Number(m[1])
    const args = m[6]!.trim()
    procs.set(pid, {
      pid,
      ppid: Number(m[2]),
      cpu: Number(m[3]),
      rssKb: Number(m[4]),
      elapsed: parseElapsed(m[5]!),
      exe: exes.get(pid) ?? args.split(/\s+/, 1)[0] ?? "",
      args,
      cmd: cleanCommand(args),
    })
  }
  return procs
}

async function listListeningPorts(): Promise<Map<number, number[]>> {
  const out = await run(["lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-u", String(UID), "-Fpn"])
  const ports = new Map<number, number[]>()
  let pid = 0
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1))
    else if (line.startsWith("n") && pid) {
      const port = Number(line.slice(line.lastIndexOf(":") + 1))
      if (!Number.isFinite(port)) continue
      const list = ports.get(pid) ?? []
      if (!list.includes(port)) list.push(port)
      ports.set(pid, list)
    }
  }
  return ports
}

async function listCwds(pids: number[]): Promise<Map<number, string>> {
  const cwds = new Map<number, string>()
  if (pids.length === 0) return cwds
  const out = await run(["lsof", "-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")])
  let pid = 0
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1))
    else if (line.startsWith("n") && pid) cwds.set(pid, line.slice(1))
  }
  return cwds
}

// ---------------------------------------------------------------------------
// Tree building
// ---------------------------------------------------------------------------

export async function scan(): Promise<Snapshot> {
  const [procs, ports] = await Promise.all([listProcs(), listListeningPorts()])

  const children = new Map<number, number[]>()
  for (const p of procs.values()) {
    const list = children.get(p.ppid) ?? []
    list.push(p.pid)
    children.set(p.ppid, list)
  }

  // Never show ourselves or anything we're running inside.
  const selfChain = new Set<number>()
  for (let pid: number | undefined = process.pid; pid && pid > 1 && !selfChain.has(pid); pid = procs.get(pid)?.ppid) {
    selfChain.add(pid)
  }

  const exeName = (p: Proc) => basename(p.exe)
  const isShellWrapper = (p: Proc) => SHELLS.has(exeName(p)) && /\s-c\s/.test(p.args)
  const isJsRuntime = (p: Proc) => JS_RUNTIMES.has(exeName(p))
  const firstWord = (p: Proc) => stripScript(p.cmd.split(/\s+/, 1)[0] ?? "")

  const isAgent = (p: Proc) => AGENTS.has(exeName(p)) || AGENTS.has(firstWord(p))
  const isExcluded = (p: Proc) =>
    selfChain.has(p.pid) ||
    isAgent(p) ||
    SYSTEM_PATHS.some((prefix) => p.exe.startsWith(prefix)) ||
    // GUI app helpers, but not Homebrew/pyenv Python, which lives in a Python.app bundle.
    (p.exe.includes(".app/Contents/") && !p.exe.includes("/Python.framework/")) ||
    (p.exe.startsWith(`${HOME}/Library/`) && !p.exe.startsWith(`${HOME}/Library/pnpm/`)) ||
    TOOLING.test(p.args)

  const matchCache = new Map<number, Pattern | null>()
  const match = (p: Proc): Pattern | null => {
    if (!matchCache.has(p.pid)) {
      // `sh -c "next dev"` is only a wrapper; the real `next dev` below it is the match.
      const m = isShellWrapper(p) ? null : PATTERNS.find(([, re]) => re.test(p.cmd))
      matchCache.set(p.pid, m ?? null)
    }
    return matchCache.get(p.pid)!
  }

  /** Nearest ancestor that isn't a `sh -c` wrapper. */
  const realParent = (p: Proc): Proc | undefined => {
    let parent = procs.get(p.ppid)
    while (parent && isShellWrapper(parent)) parent = procs.get(parent.ppid)
    return parent
  }

  // Unknown binaries that listen on a port only count if they run inside a project folder
  // (launchd/app daemons like "Raycast Backend" run from "/").
  const portOnly = [...ports.keys()].filter((pid) => {
    const p = procs.get(pid)
    return p && !isExcluded(p) && !match(p) && !isJsRuntime(p)
  })
  const portOnlyCwds = await listCwds(portOnly)
  const hasPort = (pid: number) => {
    if (!ports.has(pid)) return false
    const p = procs.get(pid)!
    if (match(p) || isJsRuntime(p)) return true
    const cwd = portOnlyCwds.get(pid)
    return !!cwd && cwd !== "/"
  }

  const devishCache = new Map<number, boolean>()
  const devish = (pid: number): boolean => {
    const cached = devishCache.get(pid)
    if (cached !== undefined) return cached
    devishCache.set(pid, false) // cycle guard
    const p = procs.get(pid)
    let result = false
    if (p && !isExcluded(p)) {
      if (match(p) || hasPort(pid)) result = true
      else if ((children.get(pid) ?? []).some(devish)) result = isJsRuntime(p) || isShellWrapper(p) || WRAPPERS.test(p.cmd)
      else if (isJsRuntime(p) && !WRAPPERS.test(p.cmd)) {
        const parent = realParent(p)
        result = !(parent && isAgent(parent))
      }
    }
    devishCache.set(pid, result)
    return result
  }

  const devishChildren = (pid: number) => (children.get(pid) ?? []).filter(devish)

  const roleOf = (pid: number): Role => {
    const p = procs.get(pid)!
    const m = match(p)
    if (m) return m[2] ?? "server"
    if (devishChildren(pid).length > 0) return "wrapper"
    if (hasPort(pid) || isJsRuntime(p)) return "runtime"
    return "other"
  }
  const isNotable = (pid: number) => roleOf(pid) !== "wrapper" && roleOf(pid) !== "other"

  const kindOf = (pid: number): string => {
    const p = procs.get(pid)!
    const m = match(p)
    if (m) return m[0]
    const word = firstWord(p)
    if (isJsRuntime(p) && !WRAPPERS.test(p.cmd)) return exeName(p)
    return word || exeName(p)
  }

  const nearestNotables = (pid: number): number[] =>
    devishChildren(pid).flatMap((c) => (isNotable(c) ? [c] : nearestNotables(c)))

  const subtree = (pid: number, out: number[] = []): number[] => {
    out.push(pid)
    for (const c of children.get(pid) ?? []) subtree(c, out)
    return out
  }

  const build = (head: number): ProcNode => {
    let rep = head
    if (!isNotable(head)) {
      const notables = nearestNotables(head)
      if (notables.length === 1) rep = notables[0]!
    }
    const role = roleOf(rep)
    const kind = kindOf(rep)
    const pids = subtree(head)

    let kids = devishChildren(rep).map(build)
    if (role === "server" || role === "db" || role === "runtime") {
      // A server's own helpers (next-server, workers, esbuild, ...) are part of it.
      kids = kids.filter((k) => k.kind !== kind && (k.role === "server" || k.role === "orchestrator" || k.role === "db"))
    }
    // turbo (node shim) -> turbo (binary): show one row.
    while (kids.length === 1 && kids[0]!.kind === kind) kids = kids[0]!.children

    const childPids = new Set(kids.flatMap((k) => k.pids))
    const ownPorts = pids.filter((pid) => !childPids.has(pid)).flatMap((pid) => ports.get(pid) ?? [])

    let cpu = 0
    let rssKb = 0
    for (const pid of pids) {
      const p = procs.get(pid)!
      cpu += p.cpu
      rssKb += p.rssKb
    }
    const repProc = procs.get(rep)!
    return {
      head,
      rep,
      kind,
      role,
      cmd: repProc.cmd,
      args: repProc.args,
      cwd: "",
      ports: [...new Set(ownPorts)].sort((a, b) => a - b),
      pids,
      cpu,
      rssKb,
      elapsed: procs.get(head)!.elapsed,
      children: kids,
    }
  }

  const roots: ProcNode[] = []
  for (const p of procs.values()) {
    if (!devish(p.pid)) continue
    if (devish(p.ppid)) continue
    roots.push(build(p.pid))
  }

  // Working directories, for the project column.
  const all: ProcNode[] = []
  const walk = (n: ProcNode) => {
    all.push(n)
    n.children.forEach(walk)
  }
  roots.forEach(walk)
  const cwds = await listCwds([...new Set(all.flatMap((n) => [n.head, n.rep]))])
  for (const n of all) n.cwd = cwds.get(n.head) ?? cwds.get(n.rep) ?? ""

  roots.sort((a, b) => a.cwd.localeCompare(b.cwd) || a.head - b.head)
  return { roots, scannedAt: Date.now(), procCount: procs.size }
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const DEV_DIR = `${HOME}/Developer`

export function projectLabel(cwd: string, parentCwd?: string): string {
  if (!cwd) return "?"
  if (parentCwd && cwd !== parentCwd && cwd.startsWith(parentCwd + "/")) return relative(parentCwd, cwd)
  if (parentCwd && cwd === parentCwd) return "."
  if (cwd.startsWith(DEV_DIR + "/")) return relative(DEV_DIR, cwd)
  if (cwd === HOME) return "~"
  if (cwd.startsWith(HOME + "/")) return "~/" + relative(HOME, cwd)
  return cwd
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    return m ? `${h}h${m}m` : `${h}h`
  }
  return `${Math.floor(seconds / 86400)}d${Math.floor((seconds % 86400) / 3600)}h`
}

export function formatMem(kb: number): string {
  if (kb < 1024) return `${kb}K`
  const mb = kb / 1024
  if (mb < 1024) return `${Math.round(mb)}M`
  return `${(mb / 1024).toFixed(1)}G`
}
