import { TextAttributes } from "@opentui/core"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import { homedir } from "node:os"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { killPids } from "./kill"
import { formatDuration, formatMem, projectLabel, scan, type ProcNode, type Snapshot } from "./procs"

const REFRESH_MS = 2000
const HOME = homedir()

const theme = {
  bg: "#0d0f16",
  text: "#c9cede",
  dim: "#5c6378",
  faint: "#353b4f",
  accent: "#7aa2f7",
  cursorBg: "#1c2135",
  selectedBg: "#1a2a22",
  selected: "#9ece6a",
  danger: "#f7768e",
  warn: "#e0af68",
  port: "#7dcfff",
}

const KIND_COLORS: Record<string, string> = {
  expo: "#b4a2ff",
  metro: "#b4a2ff",
  next: "#e6e6e6",
  vite: "#facc15",
  vitest: "#a3e635",
  turbo: "#ff5f87",
  nx: "#7aa2f7",
  concurrently: "#ff9e64",
  bun: "#fbf0df",
  node: "#8cc265",
  deno: "#70ffaf",
  email: "#ff9e64",
  drizzle: "#c5f74f",
  prisma: "#5a67d8",
  storybook: "#ff4785",
  astro: "#ff7e33",
  remix: "#e6e6e6",
  nuxt: "#00dc82",
  svelte: "#ff3e00",
  postgres: "#6aa0d8",
  redis: "#ff6b6b",
  mysql: "#4fa3c7",
  mongo: "#4faa41",
  django: "#44b78b",
  flask: "#e6e6e6",
  fastapi: "#05998b",
  uvicorn: "#05998b",
  rails: "#ff5a5f",
  go: "#00add8",
  wrangler: "#f6821f",
  convex: "#f3b01c",
}
const kindColor = (kind: string) => KIND_COLORS[kind] ?? theme.accent

interface Row {
  node: ProcNode
  depth: number
  branch: string // tree drawing prefix, e.g. "├─ "
  parentCwd?: string
}

function matches(n: ProcNode, q: string) {
  return [n.kind, n.cmd, n.cwd, String(n.rep), String(n.head), ...n.ports.map(String)].some((s) =>
    s.toLowerCase().includes(q),
  )
}

/** Keep nodes that match, their ancestors, and everything under a match. */
function filterTree(nodes: ProcNode[], q: string, ancestorMatched = false): ProcNode[] {
  if (!q) return nodes
  const out: ProcNode[] = []
  for (const n of nodes) {
    const self = ancestorMatched || matches(n, q)
    const kids = filterTree(n.children, q, self)
    if (self || kids.length) out.push({ ...n, children: kids })
  }
  return out
}

function flatten(nodes: ProcNode[], depth = 0, indent = "", parentCwd?: string, rows: Row[] = []): Row[] {
  nodes.forEach((node, i) => {
    const last = i === nodes.length - 1
    const branch = depth === 0 ? "" : indent + (last ? "└─ " : "├─ ")
    rows.push({ node, depth, branch, parentCwd })
    const nextIndent = depth === 0 ? "" : indent + (last ? "   " : "│  ")
    flatten(node.children, depth + 1, nextIndent, node.cwd, rows)
  })
  return rows
}

function allNodes(nodes: ProcNode[], out: ProcNode[] = []): ProcNode[] {
  for (const n of nodes) {
    out.push(n)
    allNodes(n.children, out)
  }
  return out
}

function treePorts(n: ProcNode): number[] {
  return [...new Set([...n.ports, ...n.children.flatMap(treePorts)])].sort((a, b) => a - b)
}

const fit = (s: string, w: number) => (w <= 0 ? "" : s.length > w ? s.slice(0, Math.max(0, w - 1)) + "…" : s.padEnd(w))
const fitLeft = (s: string, w: number) => (s.length > w ? s.slice(0, w) : s.padStart(w))
const tilde = (s: string) => s.split(HOME).join("~")

type Mode = { type: "normal" } | { type: "filter" } | { type: "confirm"; heads: number[]; force: boolean }
type Message = { text: string; color: string; at: number }

export function App() {
  const renderer = useRenderer()
  const { width, height } = useTerminalDimensions()

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cursorHead, setCursorHead] = useState<number | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [filter, setFilter] = useState("")
  const [mode, setMode] = useState<Mode>({ type: "normal" })
  const [message, setMessage] = useState<Message | null>(null)
  const [busy, setBusy] = useState(false)
  const [, setTick] = useState(0)

  const inflight = useRef(false)
  const lastIdx = useRef(0)
  const scrollRef = useRef(0)

  const refresh = useCallback(async () => {
    if (inflight.current) return
    inflight.current = true
    try {
      const snap = await scan()
      setSnapshot(snap)
      setError(null)
      const heads = new Set(allNodes(snap.roots).map((n) => n.head))
      setSelected((prev) => {
        const next = new Set([...prev].filter((h) => heads.has(h)))
        return next.size === prev.size ? prev : next
      })
    } catch (err) {
      setError(String(err))
    } finally {
      inflight.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
    const id = setInterval(() => void refresh(), REFRESH_MS)
    const tick = setInterval(() => setTick((t) => t + 1), 1000)
    return () => {
      clearInterval(id)
      clearInterval(tick)
    }
  }, [refresh])

  const flash = useCallback((text: string, color: string = theme.text) => {
    setMessage({ text, color, at: Date.now() })
  }, [])

  const roots = snapshot?.roots ?? []
  const everyNode = useMemo(() => allNodes(roots), [roots])
  const rows = useMemo(() => flatten(filterTree(roots, filter.toLowerCase())), [roots, filter])

  let cursor = rows.findIndex((r) => r.node.head === cursorHead)
  if (cursor === -1) cursor = Math.min(lastIdx.current, Math.max(0, rows.length - 1))
  lastIdx.current = cursor
  const current = rows[cursor]?.node

  // Pin the cursor to a process (not a row number) so new processes appearing don't move it.
  useEffect(() => {
    if (current && current.head !== cursorHead) setCursorHead(current.head)
  }, [current, cursorHead])

  // Layout
  const detailsHeight = 6
  const listHeight = Math.max(3, height - 2 /* header */ - 1 /* column header */ - detailsHeight - 1 /* footer */)
  if (cursor < scrollRef.current) scrollRef.current = cursor
  if (cursor >= scrollRef.current + listHeight) scrollRef.current = cursor - listHeight + 1
  scrollRef.current = Math.max(0, Math.min(scrollRef.current, Math.max(0, rows.length - listHeight)))
  const visible = rows.slice(scrollRef.current, scrollRef.current + listHeight)

  const projW = Math.max(12, Math.min(30, Math.floor(width * 0.2)))
  const kindW = 16
  const portsW = 13
  const fixed = 2 + 4 + 7 + kindW + 1 + projW + 1 + portsW + 1 + 6 + 7 + 7 + 2
  const cmdW = Math.max(0, width - fixed - 2)

  const moveTo = (idx: number) => {
    if (rows.length === 0) return
    const clamped = Math.max(0, Math.min(rows.length - 1, idx))
    setCursorHead(rows[clamped]!.node.head)
  }

  const targetHeads = (): number[] => (selected.size ? [...selected] : current ? [current.head] : [])

  const pidsFor = (heads: number[]) => {
    const set = new Set<number>()
    for (const h of heads) everyNode.find((n) => n.head === h)?.pids.forEach((p) => set.add(p))
    return [...set]
  }

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : word.endsWith("s") ? "es" : "s"}`

  const doKill = async (heads: number[], force: boolean) => {
    const pids = pidsFor(heads)
    if (!pids.length) return
    setBusy(true)
    flash(force ? `Force killing ${plural(pids.length, "process")}…` : `Stopping ${plural(pids.length, "process")}…`, theme.warn)
    const res = await killPids(pids, { force })
    setBusy(false)
    setSelected(new Set())
    if (res.survivors.length) {
      flash(`${res.survivors.length} process(es) would not die: ${res.survivors.join(", ")}`, theme.danger)
    } else {
      const forcedNote = !force && res.forced ? ` (${res.forced} needed SIGKILL)` : ""
      flash(`Killed ${heads.length} ${heads.length === 1 ? "item" : "items"}, ${plural(res.terminated, "process")}${forcedNote}`, theme.selected)
    }
    await refresh()
  }

  const quit = () => {
    renderer.destroy()
    process.exit(0)
  }

  useKeyboard((key) => {
    if (key.ctrl && key.name === "c") return quit()

    if (mode.type === "confirm") {
      if (key.name === "y" || key.name === "return") {
        setMode({ type: "normal" })
        void doKill(mode.heads, mode.force)
      } else if (key.name === "n" || key.name === "escape" || key.name === "q") {
        setMode({ type: "normal" })
        flash("Cancelled", theme.dim)
      }
      return
    }

    if (mode.type === "filter") {
      if (key.name === "escape") {
        setFilter("")
        setMode({ type: "normal" })
      } else if (key.name === "return" || key.name === "down" || key.name === "up") {
        setMode({ type: "normal" })
      } else if (key.name === "backspace") {
        setFilter((f) => f.slice(0, -1))
      } else if (key.sequence && key.sequence.length === 1 && key.sequence >= " " && !key.ctrl && !key.meta) {
        setFilter((f) => f + key.sequence)
      }
      return
    }

    switch (key.name) {
      case "q":
        return quit()
      case "escape":
        if (filter) setFilter("")
        else if (selected.size) setSelected(new Set())
        return
      case "up":
      case "k":
        return moveTo(cursor - 1)
      case "down":
      case "j":
        return moveTo(cursor + 1)
      case "pageup":
        return moveTo(cursor - listHeight)
      case "pagedown":
        return moveTo(cursor + listHeight)
      case "home":
        return moveTo(0)
      case "end":
        return moveTo(rows.length - 1)
      case "g":
        return moveTo(key.shift ? rows.length - 1 : 0)
      case "space": {
        if (!current) return
        setSelected((prev) => {
          const next = new Set(prev)
          if (next.has(current.head)) next.delete(current.head)
          else next.add(current.head)
          return next
        })
        return moveTo(cursor + 1)
      }
      case "a": {
        const heads = rows.map((r) => r.node.head)
        const allSelected = heads.length > 0 && heads.every((h) => selected.has(h))
        setSelected(allSelected ? new Set() : new Set(heads))
        return
      }
      case "r":
        flash("Refreshed", theme.dim)
        return void refresh()
      case "/":
        return setMode({ type: "filter" })
      case "o": {
        if (!current) return
        const port = treePorts(current)[0]
        if (!port) return flash("No listening port for this one", theme.dim)
        Bun.spawn([process.platform === "darwin" ? "open" : "xdg-open", `http://localhost:${port}`], { stdout: "ignore", stderr: "ignore" })
        return flash(`Opened http://localhost:${port}`, theme.port)
      }
      case "x":
      case "d":
      case "delete":
      case "backspace": {
        if (busy) return
        const heads = targetHeads()
        if (heads.length) setMode({ type: "confirm", heads, force: key.shift })
        return
      }
    }
    if (key.sequence === "/") setMode({ type: "filter" })
  })

  const portCount = new Set(everyNode.flatMap((n) => n.ports)).size
  const ago = snapshot ? Math.max(0, Math.round((Date.now() - snapshot.scannedAt) / 1000)) : 0
  const showMessage = message && Date.now() - message.at < 5000

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.bg}>
      {/* Header */}
      <box flexDirection="row" height={1} paddingLeft={1} paddingRight={1}>
        <text>
          <span fg={theme.accent} attributes={TextAttributes.BOLD}>
            {"devps"}
          </span>
          <span fg={theme.dim}>{"  "}</span>
          <span fg={theme.text}>{`${everyNode.length}`}</span>
          <span fg={theme.dim}>{` running · `}</span>
          <span fg={theme.port}>{`${portCount}`}</span>
          <span fg={theme.dim}>{` ports`}</span>
          {selected.size > 0 ? <span fg={theme.selected}>{`  · ${selected.size} selected`}</span> : null}
          {filter || mode.type === "filter" ? <span fg={theme.warn}>{`  · filter: ${filter}`}</span> : null}
        </text>
        <box flexGrow={1} />
        <text fg={theme.dim}>{busy ? "working…" : snapshot ? `updated ${ago}s ago` : "scanning…"}</text>
      </box>
      <box height={1} paddingLeft={1} paddingRight={1}>
        <text fg={theme.faint}>{"─".repeat(Math.max(0, width - 2))}</text>
      </box>

      {/* Column header */}
      <box height={1} paddingLeft={1}>
        <text fg={theme.dim} attributes={TextAttributes.BOLD}>
          {`      ${fit("PID", 7)}${fit("KIND", kindW)} ${fit("PROJECT", projW)} ${fit("PORTS", portsW)} ${fitLeft("CPU", 5)} ${fitLeft("MEM", 6)} ${fitLeft("UP", 6)}  ${fit("COMMAND", cmdW)}`}
        </text>
      </box>

      {/* Rows */}
      <box flexDirection="column" height={listHeight}>
        {error ? (
          <box paddingLeft={2}>
            <text fg={theme.danger}>{`Scan failed: ${error}`}</text>
          </box>
        ) : !snapshot ? (
          <box paddingLeft={2}>
            <text fg={theme.dim}>{"Scanning processes…"}</text>
          </box>
        ) : rows.length === 0 ? (
          <box paddingLeft={2}>
            <text fg={theme.dim}>{filter ? `Nothing matches "${filter}"` : "No dev processes running. Nice and quiet."}</text>
          </box>
        ) : (
          visible.map((row) => {
            const n = row.node
            const isCursor = n.head === current?.head
            const isSel = selected.has(n.head)
            const ports = n.children.length && !n.ports.length ? `${n.children.length} tasks` : n.ports.join(",")
            const bg = isCursor ? theme.cursorBg : isSel ? theme.selectedBg : theme.bg
            return (
              <box key={`${n.head}-${row.depth}`} height={1} paddingLeft={1} backgroundColor={bg}>
                <text>
                  <span fg={isCursor ? theme.accent : theme.bg}>{isCursor ? "▌ " : "  "}</span>
                  <span fg={isSel ? theme.selected : theme.faint}>{isSel ? "[x] " : "[ ] "}</span>
                  <span fg={theme.dim}>{fit(String(n.rep), 7)}</span>
                  <span fg={theme.faint}>{row.branch}</span>
                  <span fg={kindColor(n.kind)} attributes={row.depth === 0 ? TextAttributes.BOLD : 0}>
                    {fit(n.kind, kindW - row.branch.length)}
                  </span>
                  <span fg={theme.text}>{` ${fit(projectLabel(n.cwd, row.parentCwd), projW)}`}</span>
                  <span fg={n.ports.length ? theme.port : theme.dim}>{` ${fit(ports, portsW)}`}</span>
                  <span fg={n.cpu >= 50 ? theme.danger : n.cpu >= 10 ? theme.warn : theme.dim}>
                    {` ${fitLeft(`${n.cpu.toFixed(n.cpu >= 10 ? 0 : 1)}%`, 5)}`}
                  </span>
                  <span fg={n.rssKb > 1024 * 1024 ? theme.warn : theme.dim}>{` ${fitLeft(formatMem(n.rssKb), 6)}`}</span>
                  <span fg={theme.dim}>{` ${fitLeft(formatDuration(n.elapsed), 6)}`}</span>
                  <span fg={isCursor ? theme.text : theme.dim}>{`  ${fit(n.cmd, cmdW)}`}</span>
                </text>
              </box>
            )
          })
        )}
      </box>

      {/* Details */}
      <box
        border
        borderStyle="rounded"
        borderColor={theme.faint}
        height={detailsHeight}
        marginLeft={1}
        marginRight={1}
        paddingLeft={1}
        paddingRight={1}
        title={current ? ` ${current.kind} · pid ${current.rep} ` : " details "}
        titleAlignment="left"
        flexDirection="column"
      >
        {current ? (
          <>
            <text fg={theme.text}>{fit(tilde(current.args), width - 6)}</text>
            <text>
              <span fg={theme.dim}>{"cwd   "}</span>
              <span fg={theme.text}>{fit(tilde(current.cwd) || "?", width - 12)}</span>
            </text>
            <text>
              <span fg={theme.dim}>{"urls  "}</span>
              <span fg={theme.port}>
                {fit(treePorts(current).map((p) => `http://localhost:${p}`).join("  ") || "-", width - 12)}
              </span>
            </text>
            <text>
              <span fg={theme.dim}>{"kill  "}</span>
              <span fg={theme.text}>
                {fit(
                  `${current.pids.length} process${current.pids.length === 1 ? "" : "es"} from pid ${current.head}: ${current.pids.join(" ")}`,
                  width - 12,
                )}
              </span>
            </text>
          </>
        ) : (
          <text fg={theme.dim}>{"Nothing selected"}</text>
        )}
      </box>

      {/* Footer */}
      <box height={1} paddingLeft={1} paddingRight={1} flexDirection="row">
        {mode.type === "confirm" ? (
          <text>
            <span fg={theme.danger} attributes={TextAttributes.BOLD}>
              {`${mode.force ? "Force kill (SIGKILL)" : "Kill"} ${mode.heads.length} ${mode.heads.length === 1 ? "item" : "items"} (${plural(pidsFor(mode.heads).length, "process")})? `}
            </span>
            <span fg={theme.text}>{"y"}</span>
            <span fg={theme.dim}>{" yes  "}</span>
            <span fg={theme.text}>{"n"}</span>
            <span fg={theme.dim}>{" no"}</span>
          </text>
        ) : mode.type === "filter" ? (
          <text>
            <span fg={theme.warn}>{"/ "}</span>
            <span fg={theme.text}>{filter}</span>
            <span fg={theme.accent}>{"█"}</span>
            <span fg={theme.dim}>{"   enter keep · esc clear"}</span>
          </text>
        ) : showMessage ? (
          <text fg={message!.color}>{message!.text}</text>
        ) : (
          <text>
            {[
              ["↑↓/jk", "move"],
              ["space", "select"],
              ["a", "all"],
              ["x", "kill"],
              ["X", "force"],
              ["o", "open"],
              ["/", "filter"],
              ["r", "refresh"],
              ["q", "quit"],
            ].flatMap(([k, label]) => [
              <span key={`${k}-k`} fg={theme.text}>
                {k}
              </span>,
              <span key={`${k}-l`} fg={theme.dim}>
                {` ${label}   `}
              </span>,
            ])}
          </text>
        )}
      </box>
    </box>
  )
}
