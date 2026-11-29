import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import {
  fromVector,
  normalizeAtomicLinks,
  replaceAtomicLinks,
  searchDesignIdsByVector,
  toVector,
} from "../../src/storage/contentRepository.js";
import type { AtomicLink } from "../../src/domain/types.js";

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

  it("normalizes and deduplicates atomic links", () => {
    const link: AtomicLink = {
      id: "lnk_1",
      campaignId: "cmp_1",
      projectId: "prj_1",
      atomId: "atm_1",
      requirementId: "req_1",
      designId: "dsg_1",
      status: "covered",
      confidence: 1.5,
      evidence: "evidence",
      method: "llm",
      createdAt: "2026-01-01T00:00:00Z",
    };
    const result = normalizeAtomicLinks([link, { ...link, id: "lnk_2" }], "cmp_1", "prj_1");
    expect(result).toHaveLength(1);
    expect(result[0].confidence).toBe(1);
  });

  it("replaces campaign links inside a transaction", async () => {
    const statements: string[] = [];
    const client = {
      query: async (sql: string) => {
        statements.push(sql.trim().split(/\s+/)[0]);
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined,
    };
    const pool = { connect: async () => client } as unknown as Pool;
    const link: AtomicLink = {
      id: "lnk_1",
      campaignId: "cmp_1",
      projectId: "prj_1",
      atomId: "atm_1",
      requirementId: "req_1",
      designId: "dsg_1",
      status: "covered",
      confidence: 0.9,
      evidence: "evidence",
      method: "llm",
      createdAt: "2026-01-01T00:00:00Z",
    };
    await replaceAtomicLinks(pool, "cmp_1", "prj_1", [link]);
    expect(statements).toContain("BEGIN");
    expect(statements).toContain("DELETE");
    expect(statements).toContain("INSERT");
    expect(statements).toContain("COMMIT");
  });
});
