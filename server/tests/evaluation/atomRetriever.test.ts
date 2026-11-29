import { describe, expect, it } from "vitest";
import type { DesignUnit, RequirementAtom } from "../../src/domain/types.js";
import {
  atomCandidateLimit,
  AtomRetrievalError,
  buildAtomRetriever,
} from "../../src/evaluation/atomRetriever.js";

function design(id: string, name: string, embedding: number[]): DesignUnit {
  return {
    id,
    projectId: "prj_1",
    documentId: "doc_1",
    code: `SDD-${id}`,
    type: "子功能",
    subsystem: "数字孪生平台",
    name,
    summary: name,
    description: `${name}设计`,
    detail: "",
    sourceQuote: name,
    interfaceText: "",
    input: "",
    output: "",
    capabilities: [name],
    fields: [],
    keywords: [],
    chapter: "4 设计",
    chapterPath: ["4 设计"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: id,
    parentSourceId: "",
    confidence: 0.9,
    origin: "llm",
    reviewStatus: "pending",
    reviewNote: "",
    embedding,
    embeddingModel: "test",
    embeddingDim: embedding.length,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function atom(): RequirementAtom {
  return {
    id: "atm_1",
    projectId: "prj_1",
    requirementId: "req_1",
    ordinal: 1,
    text: "用户登录",
    sourceQuote: "用户登录",
    chapter: "3 需求",
    chapterPath: ["3 需求"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: "SRS-1",
    embedding: [1, 0],
    embeddingModel: "test",
    embeddingDim: 2,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("atom retriever", () => {
  it("retrieves top four candidates from BM25 and dense ranks", async () => {
    const units = [
      design("1", "登录接口", [1, 0]),
      design("2", "登录页面", [0.9, 0.1]),
      design("3", "用户管理", [0.7, 0.3]),
      design("4", "权限校验", [0.5, 0.5]),
      design("5", "数据导出", [0, 1]),
      design("6", "日志查询", [0, 1]),
    ];
    const retriever = buildAtomRetriever(
      units,
      { finalLimit: 4 },
      async () => ["1", "2", "3", "4", "5"],
    );
    const candidates = await retriever.rankAtom(atom(), "用户登录");
    expect(candidates).toHaveLength(4);
    expect(candidates.map((candidate) => candidate.design.name)).toContain("登录接口");
    expect(candidates[0].rrfScore).toBeGreaterThan(0);
    expect(candidates.some((candidate) => candidate.bm25Rank !== null)).toBe(true);
    expect(candidates.some((candidate) => candidate.denseRank !== null)).toBe(true);
  });

  it("uses ATOM_CANDIDATE_LIMIT as default", () => {
    expect(atomCandidateLimit({ ATOM_CANDIDATE_LIMIT: "4" } as NodeJS.ProcessEnv)).toBe(4);
    expect(atomCandidateLimit({ ATOM_CANDIDATE_LIMIT: "0" } as NodeJS.ProcessEnv)).toBe(4);
    expect(atomCandidateLimit({ ATOM_CANDIDATE_LIMIT: "99" } as NodeJS.ProcessEnv)).toBe(20);
  });

  it("fails when a design unit has no embedding", () => {
    const units = [design("1", "登录接口", [1, 0]), design("2", "无向量", [])];
    expect(() => buildAtomRetriever(units, {}, async () => [])).toThrow(AtomRetrievalError);
  });

  it("fails when the atom has no embedding", async () => {
    const retriever = buildAtomRetriever(
      [design("1", "登录接口", [1, 0])],
      {},
      async () => ["1"],
    );
    await expect(
      retriever.rankAtom({ ...atom(), embedding: undefined }, "用户登录"),
    ).rejects.toThrow("缺少 embedding");
  });
});
