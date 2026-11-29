import { describe, expect, it } from "vitest";
import type { Requirement } from "../../src/domain/types.js";
import {
  atomSplitBatchSize,
  buildRequirementAtoms,
  splitRequirementAtoms,
  splitRequirementAtomsBatch,
  type AtomSplitClient,
} from "../../src/llm/atomSplit.js";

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

function fakeClient(result: unknown): AtomSplitClient {
  return {
    chatJson: async <T>() => result as T,
  };
}

describe("LLM atom splitting", () => {
  it("accepts only atoms grounded in the source text", async () => {
    const result = await splitRequirementAtoms(
      requirement(),
      fakeClient({
        items: [
          {
            requirementId: "req_1",
            atoms: [
              { text: "用户可以登录", sourceQuote: "系统应支持用户登录。" },
              { text: "完全编造的原子", sourceQuote: "这句话不在原文中。" },
              { text: "认证失败返回 401", sourceQuote: "认证失败返回 401。" },
            ],
          },
        ],
      }),
    );
    expect(result.error).toBeUndefined();
    expect(result.drafts).toHaveLength(2);
    expect(result.drafts.map((draft) => draft.text)).toEqual([
      "用户可以登录",
      "认证失败返回 401",
    ]);
    expect(result.warnings.join("\n")).toContain("无法回溯");
  });

  it("returns an error when all atoms are invalid", async () => {
    const result = await splitRequirementAtoms(
      requirement(),
      fakeClient({
        items: [
          {
            requirementId: "req_1",
            atoms: [{ text: "无关内容", sourceQuote: "原文没有这句话。" }],
          },
        ],
      }),
    );
    expect(result.error).toBeDefined();
    expect(result.drafts).toEqual([]);
    expect(result.warnings.join("\n")).toContain("无法回溯");
  });

  it("returns an error when the LLM call fails", async () => {
    const client: AtomSplitClient = {
      chatJson: async () => {
        throw new Error("timeout");
      },
    };
    const result = await splitRequirementAtoms(requirement(), client);
    expect(result.error).toBeDefined();
    expect(result.drafts).toEqual([]);
    expect(result.warnings.join("\n")).toContain("LLM 原子批量拆分失败");
  });

  it("splits multiple requirements in one batch call", async () => {
    let calls = 0;
    const client = {
      chatJson: async () => {
        calls++;
        return {
          items: [
            {
              requirementId: "req_1",
              atoms: [{ text: "用户可以登录", sourceQuote: "系统应支持用户登录。" }],
            },
            {
              requirementId: "req_2",
              atoms: [{ text: "接口返回 200", sourceQuote: "接口成功返回 200。" }],
            },
          ],
        };
      },
    } as unknown as AtomSplitClient;
    const second = requirement({
      id: "req_2",
      description: "接口成功返回 200。",
      detail: "",
    });
    const results = await splitRequirementAtomsBatch([requirement(), second], client);
    expect(calls).toBe(1);
    expect(results.get("req_1")?.drafts[0].text).toBe("用户可以登录");
    expect(results.get("req_2")?.drafts[0].text).toBe("接口返回 200");
  });

  it("uses batches of twelve by default", async () => {
    let calls = 0;
    const client = {
      chatJson: async () => {
        calls++;
        return { items: [] };
      },
    } as unknown as AtomSplitClient;
    const requirements = Array.from({ length: 13 }, (_, index) =>
      requirement({
        id: `req_${index + 1}`,
        code: `SRS-FR-${String(index + 1).padStart(3, "0")}`,
      }),
    );
    const results = await splitRequirementAtomsBatch(requirements, client);
    expect(calls).toBe(2);
    expect(results.size).toBe(13);
    expect(results.get("req_13")?.error).toBeDefined();
  });

  it("reads the batch size from the environment", () => {
    expect(atomSplitBatchSize({ ATOM_SPLIT_BATCH_SIZE: "12" } as NodeJS.ProcessEnv)).toBe(12);
    expect(atomSplitBatchSize({ ATOM_SPLIT_BATCH_SIZE: "0" } as NodeJS.ProcessEnv)).toBe(12);
  });

  it("builds atoms only after a successful LLM split", async () => {
    const result = await buildRequirementAtoms(
      requirement(),
      fakeClient({
        items: [
          {
            requirementId: "req_1",
            atoms: [{ text: "用户可以登录", sourceQuote: "系统应支持用户登录。" }],
          },
        ],
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].text).toBe("用户可以登录");
  });

  it("throws instead of falling back when LLM fails", async () => {
    const client: AtomSplitClient = {
      chatJson: async () => {
        throw new Error("timeout");
      },
    };
    await expect(buildRequirementAtoms(requirement(), client)).rejects.toThrow("LLM 原子批量拆分失败");
  });
});
