import { describe, expect, it } from "vitest";
import {
  embeddingDimension,
  postgresSchemaStatements,
} from "../../src/storage/postgresSchema.js";

describe("PostgreSQL schema", () => {
  it("reads and validates EMBEDDING_DIM", () => {
    expect(embeddingDimension({ EMBEDDING_DIM: "1024" } as NodeJS.ProcessEnv)).toBe(1024);
    expect(() => embeddingDimension({ EMBEDDING_DIM: "0" } as NodeJS.ProcessEnv)).toThrow();
    expect(() => embeddingDimension({ EMBEDDING_DIM: "abc" } as NodeJS.ProcessEnv)).toThrow();
  });

  it("generates pgvector columns with the configured dimension", () => {
    const sql = postgresSchemaStatements(1024).join("\n");
    expect(sql).toContain("requirement_units");
    expect(sql).toContain("requirement_atoms");
    expect(sql).toContain("design_units");
    expect(sql).toContain("atomic_links");
    expect(sql).toContain("embedding vector(1024)");
    expect(sql).not.toContain("BLOB");
    expect(sql).toContain("chapter_path JSONB");
    expect(sql).toContain("capabilities JSONB");
  });
});
