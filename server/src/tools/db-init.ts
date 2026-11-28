/**
 * 外部 PostgreSQL 空库初始化。
 *
 * 用法：pnpm db:init
 */

import "../config/env.js";
import { closePostgres, getPostgresPool } from "../storage/postgres.js";
import { initializePostgres } from "../storage/postgresInit.js";

async function main(): Promise<void> {
  const result = await initializePostgres(getPostgresPool());
  console.log(
    JSON.stringify(
      {
        ok: true,
        database: result.database,
        vector: result.vectorVersion,
        schemaVersion: result.schemaVersion,
        indexVersion: result.indexVersion,
        tables: result.tables.length,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(`[db:init] ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePostgres();
  });
