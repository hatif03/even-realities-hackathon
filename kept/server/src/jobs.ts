// Background jobs (docs/hackathon/research/long-running-agents.md), after OpenMausBot's runtime contract,
// cut to one user and one process:
//   queued ──claim──▶ running ──▶ done | failed | cancelled
//                       ├─ ask() ──▶ needs_input ──answer──▶ queued
//                       └─ error ──▶ queued (backoff, ≤ maxAttempts) | failed
// A runner is re-run from the top on every attempt; `step(key, fn)` memoises each finished step in SQLite,
// so a restart or retry resumes after the last finished step and never repeats one. The terminal outcome
// is written exactly once (an UPDATE guarded by status = 'running').
import { randomUUID } from 'node:crypto'
import type { Db } from './db.ts'

export type JobStatus = 'queued' | 'running' | 'needs_input' | 'done' | 'failed' | 'cancelled'
export type Question = { key: string; text: string; choices: string[] }
export type Job = {
  id: string
  kind: string
  title: string
  input: any
  status: JobStatus
  steps: number
  progress: string
  attempts: number
  question: Question | null
  result: { summary: string[]; url?: string } | null
  error: string | null
  createdAt: number
  updatedAt: number
}
export type JobCtx = {
  id: string
  title: string
  input: any
  step<T>(key: string, fn: () => Promise<T>): Promise<T>
  progress(line: string): void
  ask(key: string, text: string, choices: string[]): Promise<string>
}
export type Runner = (ctx: JobCtx) => Promise<{ summary: string[]; url?: string }>

class Parked extends Error {}
class Stopped extends Error {}

export function migrateJobs(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, input_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', progress TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0,
      run_after INTEGER NOT NULL DEFAULT 0, question_json TEXT, result_json TEXT, error TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS job_steps (job_id TEXT NOT NULL, key TEXT NOT NULL, output_json TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (job_id, key));
    CREATE TABLE IF NOT EXISTS job_events (job_id TEXT NOT NULL, at INTEGER NOT NULL, type TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
  `)
}

export function createJobs(
  db: Db,
  runners: Record<string, Runner>,
  opts: { concurrency?: number; timeoutMs?: number; maxSteps?: number; maxAttempts?: number; backoffMs?: number; onChange?: (job: Job) => void } = {},
) {
  migrateJobs(db)
  const concurrency = opts.concurrency ?? 2
  const timeoutMs = opts.timeoutMs ?? 5 * 60_000
  const maxSteps = opts.maxSteps ?? 12
  const maxAttempts = opts.maxAttempts ?? 3
  const backoffMs = opts.backoffMs ?? 2000
  let running = 0
  let stopped = false

  const now = () => Date.now()
  const row = (id: string) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any
  function toJob(r: any): Job {
    const steps = (db.prepare('SELECT COUNT(*) AS n FROM job_steps WHERE job_id = ?').get(r.id) as { n: number }).n
    return {
      id: r.id, kind: r.kind, title: r.title, input: JSON.parse(r.input_json), status: r.status, steps, progress: r.progress, attempts: r.attempts,
      question: r.question_json ? JSON.parse(r.question_json) : null, result: r.result_json ? JSON.parse(r.result_json) : null, error: r.error, createdAt: r.created_at, updatedAt: r.updated_at,
    }
  }
  const event = (id: string, type: string, detail = '') => db.prepare('INSERT INTO job_events (job_id, at, type, detail) VALUES (?, ?, ?, ?)').run(id, now(), type, detail)
  function changed(id: string) {
    const r = row(id)
    if (r) opts.onChange?.(toJob(r))
  }
  const set = (id: string, fields: Record<string, unknown>, whereStatus?: JobStatus) => {
    const keys = Object.keys(fields)
    const sql = `UPDATE jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?${whereStatus ? ' AND status = ?' : ''}`
    const args = [...keys.map((k) => fields[k] as never), now(), id, ...(whereStatus ? [whereStatus] : [])]
    return db.prepare(sql).run(...(args as never[])).changes === 1
  }

  function enqueue(kind: string, title: string, input: unknown): string {
    if (!runners[kind]) throw new Error(`no runner for ${kind}`)
    const id = randomUUID()
    db.prepare('INSERT INTO jobs (id, kind, title, input_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, kind, title, JSON.stringify(input), now(), now())
    event(id, 'queued')
    changed(id)
    kick()
    return id
  }

  function claim(): string | null {
    const r = db.prepare("SELECT id FROM jobs WHERE status = 'queued' AND run_after <= ? ORDER BY created_at LIMIT 1").get(now()) as { id: string } | undefined
    if (!r) return null
    return db.prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued'").run(now(), r.id).changes === 1 ? r.id : null
  }

  function kick() {
    while (!stopped && running < concurrency) {
      const id = claim()
      if (!id) return
      running++
      event(id, 'running')
      changed(id)
      void run(id).finally(() => {
        running--
        kick()
      })
    }
  }

  async function run(id: string) {
    const r = row(id)
    const runner = runners[r.kind]
    const ensureRunning = () => {
      if (row(id)?.status !== 'running') throw new Stopped()
    }
    const ctx: JobCtx = {
      id,
      title: r.title,
      input: JSON.parse(r.input_json),
      async step(key, fn) {
        ensureRunning()
        const done = db.prepare('SELECT output_json FROM job_steps WHERE job_id = ? AND key = ?').get(id, key) as { output_json: string } | undefined
        if (done) return JSON.parse(done.output_json)
        const count = (db.prepare('SELECT COUNT(*) AS n FROM job_steps WHERE job_id = ?').get(id) as { n: number }).n
        if (count >= maxSteps) throw new Error(`step cap (${maxSteps}) reached`)
        const out = await fn()
        ensureRunning()
        db.prepare('INSERT OR REPLACE INTO job_steps (job_id, key, output_json, at) VALUES (?, ?, ?, ?)').run(id, key, JSON.stringify(out ?? null), now())
        event(id, 'step', key)
        changed(id)
        return out
      },
      progress(line) {
        if (set(id, { progress: line.slice(0, 80) }, 'running')) changed(id)
      },
      async ask(key, text, choices) {
        const answered = db.prepare('SELECT output_json FROM job_steps WHERE job_id = ? AND key = ?').get(id, `ask:${key}`) as { output_json: string } | undefined
        if (answered) return JSON.parse(answered.output_json)
        if (set(id, { status: 'needs_input', question_json: JSON.stringify({ key, text, choices }) }, 'running')) {
          event(id, 'needs_input', text)
          changed(id)
        }
        throw new Parked()
      },
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        runner(ctx),
        new Promise<never>((_, no) => {
          timer = setTimeout(() => no(new Error(`timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs)
          timer.unref?.() // a stuck runner must not keep the process alive
        }),
      ])
      // Exactly once: only a job that is still running can finish.
      if (set(id, { status: 'done', result_json: JSON.stringify(result), progress: '', error: null }, 'running')) {
        event(id, 'done')
        changed(id)
      }
    } catch (err) {
      if (err instanceof Parked || err instanceof Stopped) return
      const message = (err as Error).message.slice(0, 200)
      const attempts = row(id)?.attempts ?? maxAttempts
      const retry = attempts < maxAttempts && !/step cap|timed out/.test(message)
      if (set(id, retry ? { status: 'queued', run_after: now() + backoffMs * 2 ** (attempts - 1), error: message } : { status: 'failed', error: message, progress: '' }, 'running')) {
        event(id, retry ? 'retry' : 'failed', message)
        changed(id)
      }
    } finally {
      clearTimeout(timer)
    }
  }

  function answer(id: string, choice: string) {
    const r = row(id)
    if (!r || r.status !== 'needs_input') return false
    const q = JSON.parse(r.question_json) as Question
    db.prepare('INSERT OR REPLACE INTO job_steps (job_id, key, output_json, at) VALUES (?, ?, ?, ?)').run(id, `ask:${q.key}`, JSON.stringify(choice), now())
    if (!set(id, { status: 'queued', question_json: null, run_after: 0 }, 'needs_input')) return false
    event(id, 'answered', choice)
    changed(id)
    kick()
    return true
  }

  function cancel(id: string) {
    for (const from of ['queued', 'running', 'needs_input'] as const) {
      if (set(id, { status: 'cancelled', progress: '' }, from)) {
        event(id, 'cancelled')
        changed(id)
        return true
      }
    }
    return false
  }

  // One process: anything still "running" at start was interrupted. It resumes from its last finished step.
  for (const r of db.prepare("SELECT id FROM jobs WHERE status = 'running'").all() as { id: string }[]) {
    db.prepare("UPDATE jobs SET status = 'queued', run_after = 0, updated_at = ? WHERE id = ?").run(now(), r.id)
    event(r.id, 'resumed')
  }
  const ticker = setInterval(kick, 1000) // picks up jobs whose backoff has passed
  ticker.unref?.()
  kick()

  return {
    enqueue,
    answer,
    cancel,
    get: (id: string) => (row(id) ? toJob(row(id)) : undefined),
    list: (limit = 10) => (db.prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?').all(limit) as any[]).map(toJob),
    active: () => (db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").get() as { n: number }).n,
    stop: () => {
      stopped = true
      clearInterval(ticker)
    },
  }
}

export type Jobs = ReturnType<typeof createJobs>
