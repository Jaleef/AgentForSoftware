/**
 * 外部 PostgreSQL 空库初始化。
 *
 * 组合 schema 与 pgvector 索引，并校验关键表是否齐全。命令是幂等的，
 * 可以安全地在已有库上重复执行。
 */

import type { Pool } from "pg";
import { ensurePostgresSchema } from "./postgresSchema.js";
import { ensurePostgresVectorIndexes } from "./postgresIndexes.js";

export const REQUIRED_TABLES = [
  "projects",
  "documents",
  "snapshots",
  "campaigns",
  "settings",
  "judgement_cache",
  "requirement_units",
  "requirement_atoms",
  "design_units",
  "atomic_links",
  "schema_meta",
] as const;

export interface PostgresInitResult {
  database: string;
  vectorVersion: string;
  schemaVersion: string | null;
  indexVersion: string | null;
  tables: string[];
}

export function findMissingTables(existing: string[]): string[] {
  const present = new Set(existing);
  return REQUIRED_TABLES.filter((table) => !present.has(table));
}

/**
 * 对一个空库（或已有库）执行完整初始化。
 *
 * 调用 ensurePostgresSchema 建表，再创建 HNSW 索引，最后读取
 * current_database、pg_extension 和 schema_meta 做自检。
 */
export async function initializePostgres(pool: Pool): Promise<PostgresInitResult> {
  await ensurePostgresSchema(pool);
  await ensurePostgresVectorIndexes(pool);

  const client = await pool.connect();
  try {
    const meta = await client.query<{ key: string; value: string }>(
      "SELECT key, value FROM schema_meta",
    );
    const values = new Map(meta.rows.map((row) => [row.key, row.value]));
    const info = await client.query<{ database: string; vector_version: string }>(`
      SELECT
        current_database() AS database,
        (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS vector_version
    `);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'`,
    );
    const names = tables.rows.map((row) => row.table_name);
    const missing = findMissingTables(names);
    if (missing.length) throw new Error(`PostgreSQL 初始化缺少表：${missing.join(", ")}`);
    const row = info.rows[0];
    if (!row?.database || !row.vector_version) {
      throw new Error("PostgreSQL 初始化后仍无法读取数据库或 pgvector 版本。");
    }
    return {
      database: row.database,
      vectorVersion: row.vector_version,
      schemaVersion: values.get("schema_version") ?? null,
      indexVersion: values.get("vector_index_version") ?? null,
      tables: names,
    };
  } finally {
    client.release();
  }
}
