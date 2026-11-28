import { describe, expect, it } from "vitest";
import { findMissingTables, REQUIRED_TABLES } from "../../src/storage/postgresInit.js";

describe("PostgreSQL initialization", () => {
  it("requires all business and content tables", () => {
    expect(REQUIRED_TABLES).toEqual(
      expect.arrayContaining([
        "projects",
        "documents",
        "requirement_units",
        "requirement_atoms",
        "design_units",
        "atomic_links",
      ]),
    );
  });

  it("reports missing tables", () => {
    expect(findMissingTables([...REQUIRED_TABLES])).toEqual([]);
    expect(findMissingTables(["projects"])).toContain("atomic_links");
  });
});
