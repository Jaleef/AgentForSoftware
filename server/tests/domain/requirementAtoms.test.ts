import { describe, expect, it } from "vitest";
import type { Requirement } from "../../src/domain/types.js";
import {
  applyRequirementAtoms,
  assembleRequirementAtoms,
} from "../../src/domain/requirementAtoms.js";

function requirement(overrides: Partial<Requirement> = {}): Requirement {
  return {
    id: "req_1",
    projectId: "prj_1",
    documentId: "doc_1",
    code: "SRS-FR-001",
    type: "功能需求",
    subsystem: "数字孪生平台",
    title: "用户登录",
    summary: "用户可以登录",
    description: "系统应支持用户登录。认证失败返回 401。",
    detail: "",
    testSpec: "",
    chapter: "3.1 登录",
    chapterPath: ["3 需求", "3.1 登录"],
    sourceLocation: { page: 1, line: 2 },
    sourceId: "SRS-1",
    parentSourceId: "",
    confidence: 0.9,
    origin: "llm",
    reviewStatus: "pending",
    reviewNote: "",
    atomIds: [],
    atomCount: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("requirement atom generation", () => {
  it("deduplicates within one parent and attaches source quotes", () => {
    const atoms = assembleRequirementAtoms(requirement(), [
      { text: "用户可以登录", sourceQuote: "系统应支持用户登录。" },
      { text: "用户可以登录" },
      { text: "认证失败返回 401" },
    ]);
    expect(atoms).toHaveLength(2);
    expect(atoms[0].sourceQuote).toBe("系统应支持用户登录。");
    expect(atoms[1].sourceQuote).toContain("401");
    expect(atoms.map((atom) => atom.ordinal)).toEqual([1, 2]);
    expect(atoms.every((atom) => atom.requirementId === "req_1")).toBe(true);
  });

  it("keeps IDs stable across regeneration and different across parents", () => {
    const first = assembleRequirementAtoms(requirement(), [{ text: "用户可以登录" }]);
    const second = assembleRequirementAtoms(requirement(), [{ text: "用户可以登录" }]);
    const other = assembleRequirementAtoms(requirement({ id: "req_2" }), [{ text: "用户可以登录" }]);
    expect(first[0].id).toBe(second[0].id);
    expect(first[0].id).not.toBe(other[0].id);
  });

  it("updates the parent after assembly", () => {
    const parent = requirement();
    const atoms = assembleRequirementAtoms(parent, [
      { text: "用户可以登录" },
      { text: "认证失败返回 401" },
    ]);
    const updated = applyRequirementAtoms(parent, atoms);
    expect(updated.atomCount).toBe(2);
    expect(updated.atomIds).toEqual(atoms.map((atom) => atom.id));
  });

  it("caps atoms at twelve", () => {
    const drafts = Array.from({ length: 20 }, (_, index) => ({ text: `原子需求 ${index + 1}` }));
    expect(assembleRequirementAtoms(requirement(), drafts)).toHaveLength(12);
  });

  it("throws when no valid atom remains", () => {
    expect(() => assembleRequirementAtoms(requirement(), [{ text: "" }])).toThrow("没有可用的原子需求");
  });
});
