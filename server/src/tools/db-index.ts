/**
 * 在外部 PostgreSQL 上幂等创建 pgvector 索引。
 *
 * 用法：pnpm db:index
 */

import "../config/env.js";
import { closePostgres, getPostgresPool } from "../storage/postgres.js";
import { ensurePostgresVectorIndexes } from "../storage/postgresIndexes.js";

async function main(): Promise<void> {
  await ensurePostgresVectorIndexes(getPostgresPool());
  console.log("[db:index] pgvector HNSW 索引已就绪。");
}

main()
  .catch((error) => {
    console.error(`[db:index] ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePostgres();
  });
