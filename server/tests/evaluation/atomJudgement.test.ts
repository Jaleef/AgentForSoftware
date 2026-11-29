import { describe, expect, it } from "vitest";
import type { DesignUnit, RequirementAtom } from "../../src/domain/types.js";
import {
  atomJudgeBatchSize,
  judgeAtomImplementations,
  type AtomJudgementClient,
} from "../../src/evaluation/atomJudgement.js";

function atom(id: string): RequirementAtom {
  return {
    id,
    projectId: "prj_1",
    requirementId: "req_1",
    ordinal: 1,
    text: `原子 ${id}`,
    sourceQuote: `原子 ${id}`,
    chapter: "3 需求",
    chapterPath: ["3 需求"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: "SRS-1",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function design(id: string): DesignUnit {
  return {
    id,
    projectId: "prj_1",
    documentId: "doc_1",
    code: `SDD-${id}`,
    type: "子功能",
    subsystem: "全局",
    name: `设计 ${id}`,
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
    chapter: "4 设计",
    chapterPath: ["4 设计"],
    sourceLocation: { page: 1, line: 1 },
    sourceId: id,
    parentSourceId: "",
    confidence: 0.9,
    origin: "llm",
    reviewStatus: "pending",
    reviewNote: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("LLM atom judgement", () => {
  it("judges batches of eight atoms and validates candidate design IDs", async () => {
    let calls = 0;
    const inputs = Array.from({ length: 9 }, (_, index) => {
      const id = `atm_${index + 1}`;
      return {
        atom: atom(id),
        requirementTitle: "登录需求",
        candidates: [design(`dsg_${index + 1}`)],
      };
    });
    const client = {
      chatJson: async () => {
        calls++;
        return {
          items: inputs.map((input) => ({
            atomId: input.atom.id,
            implementations: [
              {
                designId: input.candidates[0].id,
                status: "covered",
                confidence: 0.9,
                evidence: "设计原文",
              },
            ],
          })),
        };
      },
    } as unknown as AtomJudgementClient;
    const result = await judgeAtomImplementations("cmp_1", "prj_1", inputs, client);
    expect(calls).toBe(2);
    expect(result.links).toHaveLength(9);
    expect(result.links[0].method).toBe("llm");
  });

  it("drops candidates outside the atom candidate list and invalid statuses", async () => {
    const input = {
      atom: atom("atm_1"),
      requirementTitle: "登录",
      candidates: [design("dsg_1")],
    };
    const client = {
      chatJson: async () => ({
        items: [
          {
            atomId: "atm_1",
            implementations: [
              { designId: "dsg_outside", status: "covered", confidence: 0.9, evidence: "x" },
              { designId: "dsg_1", status: "maybe", confidence: 0.9, evidence: "x" },
              { designId: "dsg_1", status: "partial", confidence: 0.5, evidence: "设计原文" },
            ],
          },
        ],
      }),
    } as unknown as AtomJudgementClient;
    const result = await judgeAtomImplementations("cmp_1", "prj_1", [input], client);
    expect(result.links).toHaveLength(1);
    expect(result.links[0].status).toBe("partial");
    expect(result.warnings.join("\n")).toContain("候选外设计");
    expect(result.warnings.join("\n")).toContain("非法状态");
  });

  it("throws when the LLM call fails", async () => {
    const input = { atom: atom("atm_1"), requirementTitle: "登录", candidates: [design("dsg_1")] };
    const client = {
      chatJson: async () => {
        throw new Error("timeout");
      },
    } as unknown as AtomJudgementClient;
    await expect(judgeAtomImplementations("cmp_1", "prj_1", [input], client)).rejects.toThrow(
      "LLM 原子判定失败",
    );
  });

  it("reads ATOM_JUDGE_BATCH_SIZE", () => {
    expect(atomJudgeBatchSize({ ATOM_JUDGE_BATCH_SIZE: "8" } as NodeJS.ProcessEnv)).toBe(8);
    expect(atomJudgeBatchSize({ ATOM_JUDGE_BATCH_SIZE: "0" } as NodeJS.ProcessEnv)).toBe(8);
  });
});
