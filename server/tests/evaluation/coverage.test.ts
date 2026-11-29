import { describe, expect, it } from "vitest";
import type {
  AtomicLink,
  DesignUnit,
  Requirement,
  RequirementAtom,
} from "../../src/domain/types.js";
import { buildCampaignSummary, buildCoverages } from "../../src/evaluation/coverage.js";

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
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function link(
  id: string,
  atomId: string,
  designId: string,
  status: AtomicLink["status"],
): AtomicLink {
  return {
    id,
    campaignId: "cmp_1",
    projectId: "prj_1",
    atomId,
    requirementId: "req_1",
    designId,
    status,
    confidence: 0.8,
    evidence: "证据",
    method: "llm",
    createdAt: "2026-01-01T00:00:00Z",
  };
}

describe("coverage aggregation", () => {
  it("aggregates covered and partial atoms into requirement coverage", () => {
    const result = buildCoverages(
      "cmp_1",
      [requirement()],
      [atom("atm_1", 1), atom("atm_2", 2)],
      [link("lnk_1", "atm_1", "dsg_1", "covered"), link("lnk_2", "atm_2", "dsg_2", "partial")],
      [design("dsg_1", "SDD-1"), design("dsg_2", "SDD-2")],
    );
    const coverage = result.requirementCoverages[0];
    expect(coverage.status).toBe("partial");
    expect(coverage.coverageRatio).toBe(0.75);
    expect(coverage.atomCoverages[1].coveredBy).toEqual(["SDD-2"]);
    expect(result.designCovered).toBe(2);
    expect(result.designCoverageRatio).toBe(1);

    const summary = buildCampaignSummary(result);
    expect(summary.counts.partial).toBe(1);
    expect(summary.counts.missing).toBe(0);
    expect(summary.requirementCoverage).toBe(0.75);
    expect(summary.designCoverage).toBe(1);
    expect(summary.score).toBe(87.5);
    expect(summary.gate).toBe("warn");
  });

  it("marks conflicts as mismatch with P0", () => {
    const result = buildCoverages(
      "cmp_1",
      [requirement()],
      [atom("atm_1", 1), atom("atm_2", 2)],
      [link("lnk_1", "atm_1", "dsg_1", "conflicting"), link("lnk_2", "atm_2", "dsg_1", "covered")],
      [design("dsg_1", "SDD-1")],
    );
    expect(result.requirementCoverages[0].status).toBe("mismatch");
    expect(result.requirementCoverages[0].severity).toBe("P0");
    expect(result.requirementCoverages[0].coverageRatio).toBe(0.5);
  });

  it("marks an unlinked requirement as missing", () => {
    const result = buildCoverages(
      "cmp_1",
      [requirement()],
      [atom("atm_1", 1), atom("atm_2", 2)],
      [],
      [design("dsg_1", "SDD-1")],
    );
    expect(result.requirementCoverages[0].status).toBe("missing");
    expect(result.designCovered).toBe(0);
    expect(result.designCoverageRatio).toBe(0);
  });

  it("ignores links to unknown designs", () => {
    const result = buildCoverages(
      "cmp_1",
      [requirement()],
      [atom("atm_1", 1), atom("atm_2", 2)],
      [link("lnk_1", "atm_1", "dsg_missing", "covered")],
      [design("dsg_1", "SDD-1")],
    );
    expect(result.requirementCoverages[0].status).toBe("missing");
    expect(result.designCovered).toBe(0);
  });
});
