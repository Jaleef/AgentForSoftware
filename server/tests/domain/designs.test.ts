import { describe, expect, it } from "vitest";
import type { DesignPoint } from "../../src/types.js";
import { assignDesignCodes, designFromPoint } from "../../src/domain/designs.js";

function point(overrides: Partial<DesignPoint> = {}): DesignPoint {
  return {
    id: "dp_1",
    kind: "table",
    origin: "rule",
    confidence: 0.9,
    typeHint: "子功能",
    chapter: "4.1 登录",
    chapterPath: ["4 设计", "4.1 登录"],
    location: { page: 2, line: 3 },
    sourceId: "SDD-1",
    parentSourceId: "",
    name: "登录接口",
    description: "提供登录接口。",
    detail: "校验用户名密码。",
    interfaceText: "POST /login",
    input: "用户名密码",
    output: "token",
    fields: [],
    text: "登录接口",
    judged: true,
    accepted: true,
    reason: "",
    ...overrides,
  };
}

describe("domain design generation", () => {
  it("maps a design point and uses capabilities", () => {
    const design = designFromPoint(
      point(),
      { projectId: "prj_1", documentId: "doc_1", id: "dsg_fixed" },
      {
        name: "登录接口",
        type: "子功能",
        subsystem: "数字孪生平台",
        summary: "登录能力",
        capabilities: ["校验密码", "签发 token"],
      },
      "llm",
    );
    expect(design.id).toBe("dsg_fixed");
    expect(design.code).toBe("");
    expect(design.capabilities).toEqual(["校验密码", "签发 token"]);
    expect(design).not.toHaveProperty("obligations");
    expect(design.sourceQuote).toContain("登录接口");
    expect(design.chapterPath).toEqual(["4 设计", "4.1 登录"]);
  });

  it("keeps capabilities empty when no LLM fields are supplied", () => {
    expect(designFromPoint(point(), { projectId: "p", documentId: "d" }).capabilities).toEqual([]);
  });

  it("assigns SDD codes by design type", () => {
    const module = designFromPoint(point(), { projectId: "p", documentId: "d" }, { type: "模块" });
    const fn = designFromPoint(point({ id: "dp_2" }), { projectId: "p", documentId: "d" }, { type: "子功能" });
    const page = designFromPoint(point({ id: "dp_3" }), { projectId: "p", documentId: "d" }, { type: "页面" });
    const coded = assignDesignCodes([module, fn, page]);
    expect(coded[0].code).toBe("SDD-MOD-001");
    expect(coded[1].code).toBe("SDD-FUN-001");
    expect(coded[2].code).toBe("SDD-PAGE-001");
  });
});
