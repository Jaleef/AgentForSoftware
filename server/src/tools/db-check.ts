/**
 * PostgreSQL/pgvector 健康检查脚本。
 *
 * 用法：pnpm db:check
 */

import "../config/env.js";
import { checkPostgres, closePostgres } from "../storage/postgres.js";

async function main(): Promise<void> {
  const health = await checkPostgres();
  console.log(
    JSON.stringify(
      {
        ok: true,
        database: health.database,
        user: health.user,
        vector: health.vectorVersion,
        server: health.serverVersion.split(" ").slice(0, 2).join(" "),
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(`[db:check] ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePostgres();
  });
