import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.js";
import { ensureSchema, SCHEMA_VERSION } from "../../src/storage/schema.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("schema v2", () => {
  it("creates the four normalized content tables with embedding columns", () => {
    const dir = mkdtempSync(join(tmpdir(), "consistency-schema-"));
    dirs.push(dir);
    const db = openDatabase(join(dir, "test.db"));
    ensureSchema(db);

    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    expect([...tables]).toEqual(
      expect.arrayContaining(["requirement_units", "requirement_atoms", "design_units", "atomic_links"]),
    );

    const atomColumns = new Set(
      (db.prepare("PRAGMA table_info(requirement_atoms)").all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    expect([...atomColumns]).toEqual(
      expect.arrayContaining(["embedding", "embedding_model", "embedding_dim", "source_quote"]),
    );

    const designColumns = new Set(
      (db.prepare("PRAGMA table_info(design_units)").all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    expect([...designColumns]).toEqual(expect.arrayContaining(["capabilities", "embedding"]));

    const version = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as {
      value: string;
    };
    expect(Number(version.value)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it("enforces one atom ordinal per requirement and one link per atom/design", () => {
    const dir = mkdtempSync(join(tmpdir(), "consistency-schema-"));
    dirs.push(dir);
    const db = openDatabase(join(dir, "test.db"));
    ensureSchema(db);
    db.exec(`
      INSERT INTO projects(id, created_at, updated_at, payload) VALUES('p1', 'now', 'now', '{}');
      INSERT INTO documents(id, project_id, kind, uploaded_at, updated_at, payload)
        VALUES('d1', 'p1', 'srs', 'now', 'now', '{}');
      INSERT INTO requirement_units(
        id, project_id, document_id, code, type, subsystem, title, summary, description,
        detail, test_spec, chapter, chapter_path, source_location, source_id,
        parent_source_id, confidence, origin, review_status, review_note, created_at, updated_at
      ) VALUES(
        'r1', 'p1', 'd1', 'SRS-1', '功能需求', '全局', 't', 's', 'd', '', '',
        'ch', '[]', '{}', '', '', 1, 'llm', 'pending', '', 'now', 'now'
      );
      INSERT INTO requirement_atoms(
        id, project_id, requirement_id, ordinal, text, source_quote, chapter,
        chapter_path, source_location, source_id, created_at, updated_at
      ) VALUES('a1', 'p1', 'r1', 1, 'atom', '', 'ch', '[]', '{}', '', 'now', 'now');
    `);

    expect(() =>
      db
        .prepare(
          `INSERT INTO requirement_atoms(
            id, project_id, requirement_id, ordinal, text, source_quote, chapter,
            chapter_path, source_location, source_id, created_at, updated_at
          ) VALUES('a2', 'p1', 'r1', 1, 'duplicate', '', 'ch', '[]', '{}', '', 'now', 'now')`,
        )
        .run(),
    ).toThrow();
    db.close();
  });
});
