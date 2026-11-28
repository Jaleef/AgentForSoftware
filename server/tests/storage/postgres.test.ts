import { describe, expect, it } from "vitest";
import { postgresConfig } from "../../src/storage/postgres.js";

describe("postgresConfig", () => {
  it("reads DATABASE_URL and clamps the pool size", () => {
    expect(
      postgresConfig({
        DATABASE_URL: "postgres://user:pass@127.0.0.1:5432/db",
        PG_POOL_MAX: "999",
      } as NodeJS.ProcessEnv),
    ).toEqual({
      connectionString: "postgres://user:pass@127.0.0.1:5432/db",
      max: 50,
    });
  });

  it("requires DATABASE_URL", () => {
    expect(() => postgresConfig({} as NodeJS.ProcessEnv)).toThrow("DATABASE_URL");
  });
});
