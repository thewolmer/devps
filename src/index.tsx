#!/usr/bin/env bun
import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { App } from "./app"

if (process.platform !== "darwin" && process.platform !== "linux") {
  console.error("devps needs macOS or Linux (it reads ps and lsof).")
  process.exit(1)
}

const renderer = await createCliRenderer({ exitOnCtrlC: false })
createRoot(renderer).render(<App />)
