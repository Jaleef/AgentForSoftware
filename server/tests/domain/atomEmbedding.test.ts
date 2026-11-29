import { describe, expect, it } from "vitest";
import type { Requirement, RequirementAtom } from "../../src/domain/types.js";
import {
  configuredEmbeddingDimension,
  embedRequirementAtoms,
} from "../../src/domain/atomEmbedding.js";

function requirement(): Requirement {
  return {
    id: "req_1",
    projectId: "prj_1",
    documentId: "doc_1",
    code: "SRS-FR-001",
    type: "功能需求",
    subsystem: "数字孪生平台",
    title: "用户登录",
    summary: "",
    description: "系统应支持用户登录。",
    detail: "",
    testSpec: "",
    chapter: "3.1 登录",
    chapterPath: ["3 需求", "3.1 登录"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: "SRS-1",
    parentSourceId: "",
    confidence: 0.9,
    origin: "llm",
    reviewStatus: "pending",
    reviewNote: "",
    atomIds: ["atm_1", "atm_2"],
    atomCount: 2,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function atom(id: string, text: string, overrides: Partial<RequirementAtom> = {}): RequirementAtom {
  return {
    id,
    projectId: "prj_1",
    requirementId: "req_1",
    ordinal: Number(id.slice(-1)),
    text,
    sourceQuote: text,
    chapter: "3.1 登录",
    chapterPath: ["3 需求", "3.1 登录"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: "SRS-1",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("requirement atom embedding", () => {
  it("writes vectors and metadata", async () => {
    const atoms = await embedRequirementAtoms(requirement(), [atom("atm_1", "登录"), atom("atm_2", "401")], {
      model: "test-model",
      dimension: 2,
      embed: async (texts) => texts.map((_, index) => [index + 1, 0]),
    });
    expect(atoms[0].embedding).toEqual([1, 0]);
    expect(atoms[1].embedding).toEqual([2, 0]);
    expect(atoms[0].embeddingModel).toBe("test-model");
    expect(atoms[0].embeddingDim).toBe(2);
    expect(atoms[0].embeddedAt).toBeTruthy();
  });

  it("skips atoms with matching model and dimension", async () => {
    let calls = 0;
    const existing = atom("atm_1", "登录", {
      embedding: [1, 0],
      embeddingModel: "test-model",
      embeddingDim: 2,
    });
    const result = await embedRequirementAtoms(requirement(), [existing, atom("atm_2", "401")], {
      model: "test-model",
      dimension: 2,
      embed: async (texts) => {
        calls++;
        return texts.map(() => [0, 1]);
      },
    });
    expect(calls).toBe(1);
    expect(result[0].embedding).toEqual([1, 0]);
    expect(result[1].embedding).toEqual([0, 1]);
  });

  it("throws on dimension mismatch", async () => {
    await expect(
      embedRequirementAtoms(requirement(), [atom("atm_1", "登录")], {
        model: "test-model",
        dimension: 2,
        embed: async () => [[1, 2, 3]],
      }),
    ).rejects.toThrow("维度不匹配");
  });

  it("throws when the provider returns no vectors", async () => {
    await expect(
      embedRequirementAtoms(requirement(), [atom("atm_1", "登录")], {
        model: "test-model",
        dimension: 2,
        embed: async () => undefined,
      }),
    ).rejects.toThrow("数量不匹配");
  });

  it("validates EMBEDDING_DIM", () => {
    expect(configuredEmbeddingDimension({ EMBEDDING_DIM: "1024" } as NodeJS.ProcessEnv)).toBe(1024);
    expect(() => configuredEmbeddingDimension({ EMBEDDING_DIM: "0" } as NodeJS.ProcessEnv)).toThrow();
  });
});
