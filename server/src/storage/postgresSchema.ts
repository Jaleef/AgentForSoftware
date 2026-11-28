/**
 * PostgreSQL + pgvector schema。
 *
 * 业务 Store 尚未切换；本模块只定义幂等建表逻辑，供后续 migration/store
 * 步骤调用。向量维度来自 EMBEDDING_DIM，建表前必须与 embedding 模型一致。
 */

import type { Pool } from "pg";

export const POSTGRES_SCHEMA_VERSION = 1;

/** 读取并校验 embedding 向量维度。 */
export function embeddingDimension(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.EMBEDDING_DIM ?? 1024);
  if (!Number.isInteger(value) || value < 1 || value > 8192) {
    throw new Error("EMBEDDING_DIM 必须是 1–8192 的整数。");
  }
  return value;
}

/**
 * 生成 PostgreSQL schema 语句。
 *
 * 只做 DDL，不创建 extension；外部数据库必须预先安装 pgvector。
 * 向量列维度直接嵌入 SQL，因此不同维度不能共用同一张表。
 */
export function postgresSchemaStatements(dim: number): string[] {
  if (!Number.isInteger(dim) || dim < 1 || dim > 8192) {
    throw new Error("embedding dimension 必须是 1–8192 的整数。");
  }
  return [
    `CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      payload JSONB NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      uploaded_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      payload JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_documents_project
      ON documents(project_id, kind, uploaded_at DESC)`,
    `CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL,
      payload JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_snapshots_project
      ON snapshots(project_id, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      payload JSONB NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_campaigns_project
      ON campaigns(project_id, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS judgement_cache (
      cache_key TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      last_used_at TIMESTAMPTZ NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS requirement_units (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      type TEXT NOT NULL,
      subsystem TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      description TEXT NOT NULL,
      detail TEXT NOT NULL,
      test_spec TEXT NOT NULL,
      chapter TEXT NOT NULL,
      chapter_path JSONB NOT NULL,
      source_location JSONB NOT NULL,
      source_id TEXT NOT NULL,
      parent_source_id TEXT NOT NULL,
      confidence REAL NOT NULL,
      origin TEXT NOT NULL,
      review_status TEXT NOT NULL,
      review_note TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      UNIQUE(project_id, code)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_requirement_units_project
      ON requirement_units(project_id, code)`,
    `CREATE INDEX IF NOT EXISTS idx_requirement_units_document
      ON requirement_units(document_id)`,
    `CREATE TABLE IF NOT EXISTS requirement_atoms (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT NOT NULL REFERENCES requirement_units(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL,
      text TEXT NOT NULL,
      source_quote TEXT NOT NULL,
      chapter TEXT NOT NULL,
      chapter_path JSONB NOT NULL,
      source_location JSONB NOT NULL,
      source_id TEXT NOT NULL,
      source_point_id TEXT,
      embedding vector(${dim}),
      embedding_model TEXT,
      embedding_dim INTEGER,
      embedded_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      UNIQUE(requirement_id, ordinal)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_requirement_atoms_project
      ON requirement_atoms(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_requirement_atoms_requirement
      ON requirement_atoms(requirement_id, ordinal)`,
    `CREATE TABLE IF NOT EXISTS design_units (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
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
      capabilities JSONB NOT NULL,
      fields JSONB NOT NULL,
      keywords JSONB NOT NULL,
      chapter TEXT NOT NULL,
      chapter_path JSONB NOT NULL,
      source_location JSONB NOT NULL,
      source_id TEXT NOT NULL,
      parent_source_id TEXT NOT NULL,
      confidence REAL NOT NULL,
      origin TEXT NOT NULL,
      review_status TEXT NOT NULL,
      review_note TEXT NOT NULL,
      embedding vector(${dim}),
      embedding_model TEXT,
      embedding_dim INTEGER,
      embedded_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      UNIQUE(project_id, code)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_design_units_project
      ON design_units(project_id, code)`,
    `CREATE INDEX IF NOT EXISTS idx_design_units_document
      ON design_units(document_id)`,
    `CREATE TABLE IF NOT EXISTS atomic_links (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      atom_id TEXT NOT NULL,
      requirement_id TEXT NOT NULL,
      design_id TEXT NOT NULL,
      status TEXT NOT NULL,
      confidence REAL NOT NULL,
      evidence TEXT NOT NULL,
      method TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      UNIQUE(campaign_id, atom_id, design_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_atomic_links_campaign
      ON atomic_links(campaign_id)`,
    `CREATE INDEX IF NOT EXISTS idx_atomic_links_atom
      ON atomic_links(atom_id)`,
    `CREATE INDEX IF NOT EXISTS idx_atomic_links_design
      ON atomic_links(design_id)`,
    `INSERT INTO schema_meta(key, value)
      VALUES('schema_version', '${POSTGRES_SCHEMA_VERSION}')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ];
}

/**
 * 幂等创建 PostgreSQL schema。
 *
 * 先确认 pgvector 已存在，再在一个事务内执行 DDL。项目不负责安装
 * extension；外部数据库没有 vector 时直接报错。
 */
export async function ensurePostgresSchema(pool: Pool, dim = embeddingDimension()): Promise<void> {
  const statements = postgresSchemaStatements(dim);
  const client = await pool.connect();
  try {
    const extension = await client.query<{ extversion: string }>(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    );
    if (!extension.rows[0]?.extversion) {
      throw new Error("外部 PostgreSQL 未安装 pgvector，请先安装 vector 扩展。");
    }
    await client.query("BEGIN");
    for (const statement of statements) await client.query(statement);
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    throw error;
  } finally {
    client.release();
  }
}
