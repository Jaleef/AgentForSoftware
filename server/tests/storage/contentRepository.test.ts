import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import {
  fromVector,
  searchDesignIdsByVector,
  toVector,
} from "../../src/storage/contentRepository.js";

describe("content repository serialization", () => {
  it("serializes vectors as pgvector input", () => {
    expect(toVector([0.1, 0.2])).toBe("[0.10000000,0.20000000]");
    expect(toVector(undefined)).toBeNull();
    expect(toVector([])).toBeNull();
  });

  it("parses pgvector text values", () => {
    expect(fromVector("[0.1,0.2]")).toEqual([0.1, 0.2]);
    expect(fromVector([1, 2])).toEqual([1, 2]);
    expect(fromVector(null)).toBeUndefined();
    expect(fromVector("bad-json")).toBeUndefined();
  });

  it("queries design candidates with pgvector cosine distance", async () => {
    let sql = "";
    let params: unknown[] = [];
    const pool = {
      query: async (statement: string, values: unknown[]) => {
        sql = statement;
        params = values;
        return { rows: [{ id: "dsg_1" }, { id: "dsg_2" }] };
      },
    } as unknown as Pool;
    const ids = await searchDesignIdsByVector(pool, "prj_1", [0.1, 0.2], 4);
    expect(ids).toEqual(["dsg_1", "dsg_2"]);
    expect(sql).toContain("embedding <=> $2::vector");
    expect(sql).toContain("ORDER BY");
    expect(params).toEqual(["prj_1", "[0.10000000,0.20000000]", 4]);
  });
});
