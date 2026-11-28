/**
 * 在外部 PostgreSQL 上幂等创建 schema。
 *
 * 用法：pnpm db:schema
 * 要求外部库已安装 pgvector；脚本不会创建 extension。
 */

import "../config/env.js";
import { closePostgres, getPostgresPool } from "../storage/postgres.js";
import { ensurePostgresSchema } from "../storage/postgresSchema.js";

async function main(): Promise<void> {
  await ensurePostgresSchema(getPostgresPool());
  console.log("[db:schema] PostgreSQL schema 已就绪。");
}

main()
  .catch((error) => {
    console.error(`[db:schema] ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePostgres();
  });
