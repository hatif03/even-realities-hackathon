import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// One file, one connection. Tables grow with the milestones (PRD §6.3).
export function openDb(path = process.env.DATABASE_PATH ?? './data/kept.db'): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL DEFAULT 'ears',
      created_at INTEGER NOT NULL,
      last_seen INTEGER
    );
    CREATE TABLE IF NOT EXISTS pairings (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      device_id TEXT,
      token_once TEXT
    );
    CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL); -- AES-GCM sealed
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS web_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL); -- dashboard sign-in
    -- status: pending | held | done | dropped
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      view_json TEXT NOT NULL,
      priority REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      approval_id TEXT,
      created_at INTEGER NOT NULL
    );
    -- status: pending | holding | executing | sent | failed | dropped | unknown (PRD §6.7)
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL, -- exactly what the executor sends; never regenerated after approval
      label TEXT NOT NULL,        -- what the undo screen says ("Sending to Sam")
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      send_at INTEGER,
      decided_via TEXT,
      result_json TEXT,
      created_at INTEGER NOT NULL
    );
  `)
  // Added after the first release: a card's link to what made it (e.g. job:<id>).
  const cols = db.prepare('PRAGMA table_info(cards)').all() as { name: string }[]
  if (!cols.some((c) => c.name === 'ref')) db.exec('ALTER TABLE cards ADD COLUMN ref TEXT')
  return db
}

export type Db = DatabaseSync
