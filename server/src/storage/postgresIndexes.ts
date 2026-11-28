/**
 * pgvector HNSW 索引。
 *
 * schema 建表与索引分开执行：HNSW 构建比普通 DDL 重，后续可以在
 * 部署窗口单独运行，而不是每次 schema migration 都重建。
 */

import type { Pool } from "pg";

export const VECTOR_INDEX_VERSION = 1;

/**
 * 生成 pgvector HNSW 索引语句。
 *
 * 两个向量列都使用 cosine 距离，与 embedding 归一化后的余弦相似度一致。
 * 当前项目在空库/小数据量上运行，使用普通 CREATE INDEX；大表上线时可
 * 改为 CREATE INDEX CONCURRENTLY 并放到独立维护窗口。
 */
export function postgresVectorIndexStatements(): string[] {
  return [
    `CREATE INDEX IF NOT EXISTS idx_requirement_atoms_embedding
      ON requirement_atoms
      USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64)`,
    `CREATE INDEX IF NOT EXISTS idx_design_units_embedding
      ON design_units
      USING hnsw (embedding vector_cosine_ops)
      WITH (m = 16, ef_construction = 64)`,
    `INSERT INTO schema_meta(key, value)
      VALUES('vector_index_version', '${VECTOR_INDEX_VERSION}')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ];
}

/**
 * 幂等创建 pgvector 索引。
 *
 * 调用方必须保证 requirement_atoms / design_units 已存在且 embedding 列
 * 维度与数据库一致；没有 pgvector 时直接报错。
 */
export async function ensurePostgresVectorIndexes(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    const extension = await client.query<{ extversion: string }>(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    );
    if (!extension.rows[0]?.extversion) {
      throw new Error("外部 PostgreSQL 未安装 pgvector，无法创建向量索引。");
    }
    await client.query("BEGIN");
    for (const statement of postgresVectorIndexStatements()) await client.query(statement);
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
