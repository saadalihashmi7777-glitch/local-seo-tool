import "server-only";

import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { AuditResult, AuditSummaryRow } from "./types";
import type { PreviousSnapshot } from "./reviews";

/**
 * Local audit history, in a single SQLite file next to the project.
 *
 * Two reasons this exists beyond "so you can look at old audits":
 *   1. SERP credits cost money — reopening a past audit should not re-run one.
 *   2. Review velocity is only computable from two snapshots taken apart in
 *      time, so competitor review counts are stored in their own table.
 */

let db: Database.Database | null = null;

function resolveDatabasePath(): string {
  const configured = process.env.DATABASE_PATH ?? "data/local-seo.db";
  return isAbsolute(configured) ? configured : join(process.cwd(), configured);
}

export function getDb(): Database.Database {
  if (db) return db;

  const path = resolveDatabasePath();
  const directory = dirname(path);
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });

  db = new Database(path);
  // WAL keeps reads from blocking the write at the end of an audit.
  db.pragma("journal_mode = WAL");
  // Foreign keys stay off until after the migration below — see the note there.

  db.exec(`
    CREATE TABLE IF NOT EXISTS audits (
      id             TEXT PRIMARY KEY,
      created_at     TEXT NOT NULL,
      business_name  TEXT NOT NULL,
      city           TEXT NOT NULL,
      keyword        TEXT NOT NULL,
      website        TEXT,
      overall        INTEGER NOT NULL,
      -- Nullable on purpose: NULL means "this pillar was not measured on that
      -- run", which is a different statement from a score of zero.
      on_page        INTEGER,
      local_score    INTEGER,
      gmb_score      INTEGER,
      off_page       INTEGER,
      aeo_score      INTEGER,
      ai_visibility  INTEGER,
      payload        TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS audits_created_idx ON audits (created_at DESC);
    CREATE INDEX IF NOT EXISTS audits_target_idx  ON audits (keyword, city, created_at DESC);

    CREATE TABLE IF NOT EXISTS competitor_snapshots (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      audit_id   TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      keyword    TEXT NOT NULL,
      city       TEXT NOT NULL,
      name       TEXT NOT NULL,
      place_id   TEXT,
      position   INTEGER,
      rating     REAL,
      reviews    INTEGER,
      is_you     INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS snapshots_target_idx
      ON competitor_snapshots (keyword, city, created_at DESC);
  `);

  migrateNullablePillars(db);
  addMissingColumns(db);
  db.pragma("foreign_keys = ON");

  return db;
}

/**
 * Adds pillar columns introduced after a database was first created.
 * ALTER TABLE ADD COLUMN is cheap and non-destructive, so new pillars can land
 * without anyone losing their audit history.
 */
function addMissingColumns(database: Database.Database): void {
  const existing = new Set(
    (database.prepare(`PRAGMA table_info(audits)`).all() as { name: string }[]).map((c) => c.name),
  );

  for (const column of ["aeo_score", "ai_visibility"]) {
    if (!existing.has(column)) {
      database.exec(`ALTER TABLE audits ADD COLUMN ${column} INTEGER`);
    }
  }
}

/**
 * Earlier versions declared the pillar score columns NOT NULL, which rejects
 * the NULL that now means "not measured". CREATE TABLE IF NOT EXISTS will not
 * relax a constraint on an existing file, and SQLite cannot drop NOT NULL in
 * place, so the table is rebuilt — but only when the old constraint is
 * actually present.
 */
function migrateNullablePillars(database: Database.Database): void {
  const columns = database.prepare(`PRAGMA table_info(audits)`).all() as {
    name: string;
    notnull: number;
  }[];

  const stale = columns.some(
    (column) =>
      ["on_page", "local_score", "gmb_score", "off_page"].includes(column.name) &&
      column.notnull === 1,
  );
  if (!stale) return;

  // DROP TABLE with foreign keys enabled fires the ON DELETE CASCADE on
  // competitor_snapshots, which would silently wipe every review-velocity
  // baseline. The pragma cannot be changed inside a transaction, so it is
  // handled here, around it.
  database.pragma("foreign_keys = OFF");

  database.transaction(() => {
    database.exec(`
      CREATE TABLE audits_migrated (
        id             TEXT PRIMARY KEY,
        created_at     TEXT NOT NULL,
        business_name  TEXT NOT NULL,
        city           TEXT NOT NULL,
        keyword        TEXT NOT NULL,
        website        TEXT,
        overall        INTEGER NOT NULL,
        on_page        INTEGER,
        local_score    INTEGER,
        gmb_score      INTEGER,
        off_page       INTEGER,
        payload        TEXT NOT NULL
      );

      -- Columns added later (aeo_score, ai_visibility) are re-added by
      -- addMissingColumns() after this runs, so they are not listed here.
      INSERT INTO audits_migrated
        SELECT id, created_at, business_name, city, keyword, website,
               overall, on_page, local_score, gmb_score, off_page, payload
        FROM audits;

      DROP TABLE audits;
      ALTER TABLE audits_migrated RENAME TO audits;

      CREATE INDEX IF NOT EXISTS audits_created_idx ON audits (created_at DESC);
      CREATE INDEX IF NOT EXISTS audits_target_idx  ON audits (keyword, city, created_at DESC);
    `);
  })();
}

/**
 * Closes the connection and clears the cached handle, so the next getDb()
 * reopens from DATABASE_PATH. Used by the smoke test to point at a second
 * database inside one process; harmless in normal use.
 */
export function closeDb(): void {
  db?.close();
  db = null;
}

interface AuditRow {
  id: string;
  created_at: string;
  business_name: string;
  city: string;
  keyword: string;
  overall: number;
  /** NULL when that pillar was not measured on the run. */
  on_page: number | null;
  local_score: number | null;
  gmb_score: number | null;
  off_page: number | null;
  aeo_score: number | null;
  ai_visibility: number | null;
  payload: string;
}

export function saveAudit(result: AuditResult, youName: string): void {
  const database = getDb();

  const insertAudit = database.prepare(`
    INSERT INTO audits (
      id, created_at, business_name, city, keyword, website,
      overall, on_page, local_score, gmb_score, off_page, aeo_score, ai_visibility, payload
    ) VALUES (
      @id, @created_at, @business_name, @city, @keyword, @website,
      @overall, @on_page, @local_score, @gmb_score, @off_page, @aeo_score, @ai_visibility, @payload
    )
  `);

  const insertSnapshot = database.prepare(`
    INSERT INTO competitor_snapshots
      (audit_id, created_at, keyword, city, name, place_id, position, rating, reviews, is_you)
    VALUES
      (@audit_id, @created_at, @keyword, @city, @name, @place_id, @position, @rating, @reviews, @is_you)
  `);

  // One transaction: an audit row without its snapshots would silently break
  // the next run's velocity calculation.
  const write = database.transaction(() => {
    insertAudit.run({
      id: result.id,
      created_at: result.createdAt,
      business_name: result.input.name,
      city: result.input.city,
      keyword: result.input.keyword,
      website: result.input.website ?? null,
      overall: result.scores.overall,
      // NULL, not 0, for a pillar that never ran — otherwise history shows a
      // skipped crawl as a catastrophic on-page score.
      on_page: result.scores.measured.onPage ? result.scores.onPage : null,
      local_score: result.scores.measured.local ? result.scores.local : null,
      gmb_score: result.scores.measured.gmb ? result.scores.gmb : null,
      off_page: result.scores.measured.offPage ? result.scores.offPage : null,
      aeo_score: result.scores.measured.aeo ? result.scores.aeo : null,
      ai_visibility: result.scores.measured.aiVisibility ? result.scores.aiVisibility : null,
      payload: JSON.stringify(result),
    });

    for (const competitor of result.localPack?.competitors ?? []) {
      insertSnapshot.run({
        audit_id: result.id,
        created_at: result.createdAt,
        keyword: result.input.keyword,
        city: result.input.city,
        name: competitor.name,
        place_id: competitor.placeId ?? null,
        position: competitor.position,
        rating: competitor.rating ?? null,
        reviews: competitor.reviews ?? null,
        is_you: competitor.name === youName ? 1 : 0,
      });
    }
  });

  write();
}

export function listAudits(limit = 50): AuditSummaryRow[] {
  const rows = getDb()
    .prepare(
      `SELECT id, created_at, business_name, city, keyword, overall,
              on_page, local_score, gmb_score, off_page, aeo_score, ai_visibility
       FROM audits ORDER BY created_at DESC LIMIT ?`,
    )
    .all(limit) as Omit<AuditRow, "payload">[];

  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    businessName: row.business_name,
    city: row.city,
    keyword: row.keyword,
    overall: row.overall,
    onPage: row.on_page,
    local: row.local_score,
    gmb: row.gmb_score,
    offPage: row.off_page,
    aeo: row.aeo_score,
    aiVisibility: row.ai_visibility,
  }));
}

export function getAudit(id: string): AuditResult | null {
  const row = getDb().prepare(`SELECT payload FROM audits WHERE id = ?`).get(id) as
    | { payload: string }
    | undefined;

  if (!row) return null;
  try {
    return JSON.parse(row.payload) as AuditResult;
  } catch {
    return null;
  }
}

export function deleteAudit(id: string): boolean {
  const info = getDb().prepare(`DELETE FROM audits WHERE id = ?`).run(id);
  return info.changes > 0;
}

/**
 * Most recent snapshot for the same keyword + city, used as the baseline for
 * review velocity. Excludes the audit currently being written.
 */
export function getPreviousSnapshot(
  keyword: string,
  city: string,
  excludeAuditId?: string,
): PreviousSnapshot | null {
  const database = getDb();

  const latest = database
    .prepare(
      `SELECT audit_id, created_at FROM competitor_snapshots
       WHERE keyword = ? AND city = ? AND audit_id != ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(keyword, city, excludeAuditId ?? "") as
    | { audit_id: string; created_at: string }
    | undefined;

  if (!latest) return null;

  const entries = database
    .prepare(
      `SELECT name, reviews, is_you FROM competitor_snapshots
       WHERE audit_id = ? AND reviews IS NOT NULL`,
    )
    .all(latest.audit_id) as { name: string; reviews: number; is_you: number }[];

  if (entries.length === 0) return null;

  return {
    createdAt: latest.created_at,
    entries: entries.map((entry) => ({
      name: entry.name,
      reviews: entry.reviews,
      isYou: entry.is_you === 1,
    })),
  };
}

/** Score history for one keyword+city, for the trend view. */
export function getScoreHistory(
  keyword: string,
  city: string,
  limit = 20,
): {
  createdAt: string;
  overall: number;
  onPage: number | null;
  local: number | null;
  offPage: number | null;
}[] {
  const rows = getDb()
    .prepare(
      `SELECT created_at, overall, on_page, local_score, off_page FROM audits
       WHERE keyword = ? AND city = ? ORDER BY created_at ASC LIMIT ?`,
    )
    .all(keyword, city, limit) as {
    created_at: string;
    overall: number;
    on_page: number | null;
    local_score: number | null;
    off_page: number | null;
  }[];

  return rows.map((row) => ({
    createdAt: row.created_at,
    overall: row.overall,
    onPage: row.on_page,
    local: row.local_score,
    offPage: row.off_page,
  }));
}
