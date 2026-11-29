import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import type { DesignUnit, Requirement, RequirementAtom } from "../../src/domain/types.js";
import type { LlmClient } from "../../src/llm/client.js";
import { evaluateContent } from "../../src/evaluation/contentEvaluation.js";
import type { AtomRetriever } from "../../src/evaluation/atomRetriever.js";

function requirement(): Requirement {
  return {
    id: "req_1",
    projectId: "prj_1",
    documentId: "doc_1",
    code: "SRS-FR-001",
    type: "功能需求",
    subsystem: "全局",
    title: "登录",
    summary: "",
    description: "系统应支持登录。",
    detail: "",
    testSpec: "",
    chapter: "3.1",
    chapterPath: ["3.1"],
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

function atom(id: string, ordinal: number): RequirementAtom {
  return {
    id,
    projectId: "prj_1",
    requirementId: "req_1",
    ordinal,
    text: `原子 ${ordinal}`,
    sourceQuote: "",
    chapter: "3.1",
    chapterPath: ["3.1"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: "SRS-1",
    embedding: [1, 0],
    embeddingModel: "test",
    embeddingDim: 2,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function design(id: string, code: string): DesignUnit {
  return {
    id,
    projectId: "prj_1",
    documentId: "doc_2",
    code,
    type: "子功能",
    subsystem: "全局",
    name: code,
    summary: "",
    description: "",
    detail: "",
    sourceQuote: "",
    interfaceText: "",
    input: "",
    output: "",
    capabilities: [],
    fields: [],
    keywords: [],
    chapter: "4.1",
    chapterPath: ["4.1"],
    sourceLocation: { page: 2, line: 1 },
    sourceId: code,
    parentSourceId: "",
    confidence: 0.9,
    origin: "llm",
    reviewStatus: "pending",
    reviewNote: "",
    embedding: [1, 0],
    embeddingModel: "test",
    embeddingDim: 2,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("content evaluation pipeline", () => {
  it("runs retrieval, LLM judgement, link save and coverage aggregation", async () => {
    const requirements = [requirement()];
    const atoms = [atom("atm_1", 1), atom("atm_2", 2)];
    const designs = [design("dsg_1", "SDD-1")];
    const retriever: AtomRetriever = {
      rankAtom: async () => [
        { design: designs[0], rrfScore: 1, bm25Rank: 1, denseRank: 1 },
      ],
    };
    const client = {
      chatJson: async () => ({
        items: atoms.map((item) => ({
          atomId: item.id,
          implementations: [
            {
              designId: "dsg_1",
              status: "covered",
              confidence: 0.9,
              evidence: "设计原文",
            },
          ],
        })),
      }),
    } as unknown as LlmClient;
    const statements: string[] = [];
    const clientDb = {
      query: async (sql: string) => {
        statements.push(sql.trim().split(/\s+/)[0]);
        return { rows: [], rowCount: 1 };
      },
      release: () => undefined,
    };
    const pool = { connect: async () => clientDb } as unknown as Pool;

    const result = await evaluateContent(
      pool,
      "cmp_1",
      "prj_1",
      requirements,
      atoms,
      designs,
      client,
      { retriever },
    );
    expect(result.links).toHaveLength(2);
    expect(result.coverages[0].status).toBe("satisfied");
    expect(result.summary.score).toBe(100);
    expect(statements).toContain("DELETE");
  });
});
