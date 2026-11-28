import { describe, expect, it } from "vitest";
import { postgresVectorIndexStatements } from "../../src/storage/postgresIndexes.js";

describe("pgvector indexes", () => {
  it("creates cosine HNSW indexes for atoms and design units", () => {
    const sql = postgresVectorIndexStatements().join("\n");
    expect(sql).toContain("idx_requirement_atoms_embedding");
    expect(sql).toContain("idx_design_units_embedding");
    expect(sql).toContain("USING hnsw (embedding vector_cosine_ops)");
    expect(sql).toContain("m = 16");
    expect(sql).toContain("ef_construction = 64");
  });

  it("records the index version behind an idempotent upsert", () => {
    const sql = postgresVectorIndexStatements().join("\n");
    expect(sql).toContain("vector_index_version");
    expect(sql).toContain("ON CONFLICT(key) DO UPDATE");
  });
});
