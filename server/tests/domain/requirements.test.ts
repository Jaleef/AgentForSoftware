import { describe, expect, it } from "vitest";
import type { RequirementPoint } from "../../src/types.js";
import {
  assignRequirementCodes,
  requirementFromPoint,
} from "../../src/domain/requirements.js";

function point(overrides: Partial<RequirementPoint> = {}): RequirementPoint {
  return {
    id: "rp_1",
    kind: "table",
    origin: "rule",
    confidence: 0.9,
    chapter: "3.1 登录",
    chapterPath: ["3 需求", "3.1 登录"],
    location: { page: 1, line: 2 },
    sourceId: "SRS-1",
    parentSourceId: "",
    description: "系统应支持用户名密码登录。",
    detail: "认证失败返回 401。",
    testSpec: "登录成功、失败",
    text: "系统应支持用户名密码登录。认证失败返回 401。",
    judged: true,
    accepted: true,
    reason: "",
    ...overrides,
  };
}

const context = { projectId: "prj_1", documentId: "doc_1", id: "req_fixed" };

describe("domain requirement generation", () => {
  it("maps a requirement point without legacy obligations", () => {
    const result = requirementFromPoint(point(), context, {
      title: "统一登录",
      type: "功能需求",
      subsystem: "数字孪生平台",
      summary: "用户登录",
      keywords: ["登录", "认证"],
    });
    expect(result.id).toBe("req_fixed");
    expect(result.projectId).toBe("prj_1");
    expect(result.documentId).toBe("doc_1");
    expect(result.chapterPath).toEqual(["3 需求", "3.1 登录"]);
    expect(result.atomIds).toEqual([]);
    expect(result.atomCount).toBe(0);
    expect(result).not.toHaveProperty("obligations");
    expect(result).not.toHaveProperty("code", "SRS-FR-001");
  });

  it("assigns SRS codes by type", () => {
    const first = requirementFromPoint(point(), context, { type: "功能需求" });
    const second = requirementFromPoint(
      point({ id: "rp_2" }),
      {
        ...context,
        id: "req_2",
      },
      { type: "功能需求" },
    );
    const third = requirementFromPoint(point({ id: "rp_3", kind: "text" }), {
      ...context,
      id: "req_3",
    }, { type: "接口需求" });
    assignRequirementCodes([first, second, third]);
    expect(first.code).toBe("SRS-FR-001");
    expect(second.code).toBe("SRS-FR-002");
    expect(third.code).toBe("SRS-IF-001");
  });
});
