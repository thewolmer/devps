function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Zombies still answer kill(0) until their parent reaps them; they're dead for our purposes. */
async function withoutZombies(pids: number[]): Promise<number[]> {
  if (pids.length === 0) return pids
  const proc = Bun.spawn(["ps", "-o", "pid=,stat=", "-p", pids.join(",")], { stdout: "pipe", stderr: "ignore" })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  const live = new Set<number>()
  for (const line of out.split("\n")) {
    const [pid, stat] = line.trim().split(/\s+/)
    if (pid && stat && !stat.startsWith("Z")) live.add(Number(pid))
  }
  return pids.filter((pid) => live.has(pid))
}

function signal(pid: number, sig: NodeJS.Signals) {
  try {
    process.kill(pid, sig)
  } catch {
    // already gone
  }
}

export interface KillResult {
  requested: number
  terminated: number
  forced: number
  survivors: number[]
}

/**
 * Kill every pid. Default: SIGTERM, wait up to `graceMs`, then SIGKILL whatever is left.
 * With `force`, SIGKILL straight away.
 */
export async function killPids(pids: number[], { force = false, graceMs = 3000 } = {}): Promise<KillResult> {
  const unique = [...new Set(pids)].filter((pid) => pid > 1 && pid !== process.pid)
  // Children first, so parents (npm, turbo) don't respawn or print noise while dying.
  const ordered = [...unique].reverse()

  if (force) {
    ordered.forEach((pid) => signal(pid, "SIGKILL"))
  } else {
    ordered.forEach((pid) => signal(pid, "SIGTERM"))
    const deadline = Date.now() + graceMs
    while (Date.now() < deadline && unique.some(alive)) await Bun.sleep(150)
  }

  let left = unique.filter(alive)
  const forced = force ? unique.length : left.length
  if (left.length) {
    left.forEach((pid) => signal(pid, "SIGKILL"))
    await Bun.sleep(300)
    left = left.filter(alive)
  }
  left = await withoutZombies(left)

  return {
    requested: unique.length,
    terminated: unique.length - left.length,
    forced,
    survivors: left,
  }
}
