/**
 * PostgreSQL 连接池。
 *
 * 第一步只提供连接、健康检查和关闭能力；业务 Store 仍暂时使用 SQLite，
 * 等 schema/repository 步骤完成后再切换。
 */

import pg from "pg";

const { Pool } = pg;

export interface PostgresConfig {
  connectionString: string;
  max: number;
}

export interface PostgresHealth {
  database: string;
  user: string;
  serverVersion: string;
  vectorVersion: string | null;
}

let pool: pg.Pool | null = null;

/**
 * 从环境变量构造连接配置。
 *
 * DATABASE_URL 必须指向已安装 pgvector 的 PostgreSQL；连接池大小用
 * PG_POOL_MAX 覆盖，默认 10。
 */
export function postgresConfig(env: NodeJS.ProcessEnv = process.env): PostgresConfig {
  const connectionString = (env.DATABASE_URL ?? "").trim();
  if (!connectionString) {
    throw new Error("未配置 DATABASE_URL，请先在 .env 中填写 PostgreSQL 连接串。");
  }
  const max = Math.max(1, Math.min(50, Number(env.PG_POOL_MAX ?? 10) || 10));
  return { connectionString, max };
}

export function getPostgresPool(): pg.Pool {
  if (!pool) {
    const config = postgresConfig();
    pool = new Pool({
      connectionString: config.connectionString,
      max: config.max,
    });
    pool.on("error", (error) => {
      console.error("[postgres] idle client error:", error.message);
    });
  }
  return pool;
}

/**
 * 检查 PostgreSQL 连接、版本和 pgvector 扩展。
 *
 * 调用 SELECT/current_database/pg_extension；数据库不可达或未安装
 * pgvector 时抛出明确错误，供 db:check 和后续启动检查使用。
 */
export async function checkPostgres(): Promise<PostgresHealth> {
  const client = await getPostgresPool().connect();
  try {
    const result = await client.query<{
      database: string;
      user: string;
      server_version: string;
      vector_version: string | null;
    }>(`
      SELECT
        current_database() AS database,
        current_user AS user,
        version() AS server_version,
        (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS vector_version
    `);
    const row = result.rows[0];
    if (!row) throw new Error("PostgreSQL 健康检查未返回结果。");
    if (!row.vector_version) {
      throw new Error("PostgreSQL 未安装 pgvector 扩展，请执行 CREATE EXTENSION vector。");
    }
    return {
      database: row.database,
      user: row.user,
      serverVersion: row.server_version,
      vectorVersion: row.vector_version,
    };
  } finally {
    client.release();
  }
}

export async function closePostgres(): Promise<void> {
  if (!pool) return;
  await pool.end();
  pool = null;
}
