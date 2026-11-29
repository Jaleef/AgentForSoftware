import { describe, expect, it } from "vitest";
import type { DesignUnit } from "../../src/domain/types.js";
import {
  designTextForEmbedding,
  embedDesignUnits,
} from "../../src/domain/designEmbedding.js";

function design(id: string, overrides: Partial<DesignUnit> = {}): DesignUnit {
  return {
    id,
    projectId: "prj_1",
    documentId: "doc_1",
    code: "SDD-FUN-001",
    type: "子功能",
    subsystem: "数字孪生平台",
    name: "登录接口",
    summary: "提供登录",
    description: "实现登录接口",
    detail: "",
    sourceQuote: "登录接口",
    interfaceText: "POST /login",
    input: "用户名密码",
    output: "token",
    capabilities: ["校验密码", "签发 token"],
    fields: [],
    keywords: ["登录"],
    chapter: "4.1 登录",
    chapterPath: ["4 设计", "4.1 登录"],
    sourceLocation: { page: 2, line: 1 },
    sourceId: "SDD-1",
    parentSourceId: "",
    confidence: 0.9,
    origin: "llm",
    reviewStatus: "pending",
    reviewNote: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("design unit embedding", () => {
  it("combines interface, capabilities and fields into embedding text", () => {
    const text = designTextForEmbedding(design("dsg_1"));
    expect(text).toContain("登录接口");
    expect(text).toContain("POST /login");
    expect(text).toContain("校验密码");
  });

  it("writes vectors and metadata", async () => {
    const result = await embedDesignUnits([design("dsg_1"), design("dsg_2")], {
      model: "test-model",
      dimension: 2,
      embed: async (texts) => texts.map((_, index) => [index + 1, 0]),
    });
    expect(result[0].embedding).toEqual([1, 0]);
    expect(result[1].embedding).toEqual([2, 0]);
    expect(result[0].embeddingModel).toBe("test-model");
    expect(result[0].embeddingDim).toBe(2);
    expect(result[0].embeddedAt).toBeTruthy();
  });

  it("skips units with matching model and dimension", async () => {
    let calls = 0;
    const existing = design("dsg_1", {
      embedding: [1, 0],
      embeddingModel: "test-model",
      embeddingDim: 2,
    });
    const result = await embedDesignUnits([existing, design("dsg_2")], {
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
      embedDesignUnits([design("dsg_1")], {
        model: "test-model",
        dimension: 2,
        embed: async () => [[1, 2, 3]],
      }),
    ).rejects.toThrow("维度不匹配");
  });
});
