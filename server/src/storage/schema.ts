/**
 * SQLite schema。
 *
 * 顶层实体各占一行，payload 保存完整 JSON 对象；不把需求/设计/关系拆成
 * 关系表，保持 StoreData 和现有 API 兼容。
 */

import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 2;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_documents_project
  ON documents(project_id, kind, uploaded_at DESC);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_snapshots_project
  ON snapshots(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_campaigns_project
  ON campaigns(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requirement_units (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  code TEXT NOT NULL,
  type TEXT NOT NULL,
  subsystem TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  description TEXT NOT NULL,
  detail TEXT NOT NULL,
  test_spec TEXT NOT NULL,
  chapter TEXT NOT NULL,
  chapter_path TEXT NOT NULL,
  source_location TEXT NOT NULL,
  source_id TEXT NOT NULL,
  parent_source_id TEXT NOT NULL,
  confidence REAL NOT NULL,
  origin TEXT NOT NULL,
  review_status TEXT NOT NULL,
  review_note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  UNIQUE(project_id, code)
);

CREATE INDEX IF NOT EXISTS idx_requirement_units_project
  ON requirement_units(project_id, code);

CREATE INDEX IF NOT EXISTS idx_requirement_units_document
  ON requirement_units(document_id);

CREATE TABLE IF NOT EXISTS requirement_atoms (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  requirement_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  text TEXT NOT NULL,
  source_quote TEXT NOT NULL,
  chapter TEXT NOT NULL,
  chapter_path TEXT NOT NULL,
  source_location TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_point_id TEXT,
  embedding BLOB,
  embedding_model TEXT,
  embedding_dim INTEGER,
  embedded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (requirement_id) REFERENCES requirement_units(id) ON DELETE CASCADE,
  UNIQUE(requirement_id, ordinal)
);

CREATE INDEX IF NOT EXISTS idx_requirement_atoms_project
  ON requirement_atoms(project_id);

CREATE INDEX IF NOT EXISTS idx_requirement_atoms_requirement
  ON requirement_atoms(requirement_id, ordinal);

CREATE TABLE IF NOT EXISTS design_units (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  code TEXT NOT NULL,
  type TEXT NOT NULL,
  subsystem TEXT NOT NULL,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  description TEXT NOT NULL,
  detail TEXT NOT NULL,
  source_quote TEXT NOT NULL,
  interface_text TEXT NOT NULL,
  input TEXT NOT NULL,
  output TEXT NOT NULL,
  capabilities TEXT NOT NULL,
  fields TEXT NOT NULL,
  keywords TEXT NOT NULL,
  chapter TEXT NOT NULL,
  chapter_path TEXT NOT NULL,
  source_location TEXT NOT NULL,
  source_id TEXT NOT NULL,
  parent_source_id TEXT NOT NULL,
  confidence REAL NOT NULL,
  origin TEXT NOT NULL,
  review_status TEXT NOT NULL,
  review_note TEXT NOT NULL,
  embedding BLOB,
  embedding_model TEXT,
  embedding_dim INTEGER,
  embedded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  UNIQUE(project_id, code)
);

CREATE INDEX IF NOT EXISTS idx_design_units_project
  ON design_units(project_id, code);

CREATE INDEX IF NOT EXISTS idx_design_units_document
  ON design_units(document_id);

CREATE TABLE IF NOT EXISTS atomic_links (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  atom_id TEXT NOT NULL,
  requirement_id TEXT NOT NULL,
  design_id TEXT NOT NULL,
  status TEXT NOT NULL,
  confidence REAL NOT NULL,
  evidence TEXT NOT NULL,
  method TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(campaign_id, atom_id, design_id)
);

CREATE INDEX IF NOT EXISTS idx_atomic_links_campaign
  ON atomic_links(campaign_id);

CREATE INDEX IF NOT EXISTS idx_atomic_links_atom
  ON atomic_links(atom_id);

CREATE INDEX IF NOT EXISTS idx_atomic_links_design
  ON atomic_links(design_id);

CREATE TABLE IF NOT EXISTS coverage_cache (
  cache_key TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
`;

/**
 * Create tables/indexes and record the schema version for a new database.
 *
 * Existing databases keep their old version marker until the data migration
 * step finishes; simply creating empty tables must not skip that migration.
 */
export function ensureSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get("schema_version") as
    | { value?: string }
    | undefined;
  if (!row) {
    db.prepare("INSERT INTO meta(key, value) VALUES(?, ?)").run("schema_version", String(SCHEMA_VERSION));
  }
}
