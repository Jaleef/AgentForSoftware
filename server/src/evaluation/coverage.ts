/**
 * 原子链接 → Coverage 聚合。
 *
 * 原子状态优先级：conflicting > covered > partial > missing。
 * 需求覆盖率 = (covered + 0.5 * partial) / atom 数。
 */

import type {
  AtomCoverage,
  AtomicLink,
  Coverage,
  DesignContribution,
  DesignUnit,
  Requirement,
  RequirementAtom,
} from "../domain/types.js";
import { newId, nowIso } from "../util/id.js";

export interface CoverageBuildResult {
  requirementCoverages: Coverage[];
  designCovered: number;
  designTotal: number;
  designCoverageRatio: number;
}

/** 将需求级 Coverage 聚合为 CampaignSummary。 */
export function buildCampaignSummary(
  result: CoverageBuildResult,
): import("../types.js").CampaignSummary {
  const coverages = result.requirementCoverages;
  const total = coverages.length || 1;
  const requirementCoverage =
    Math.round(
      (coverages.reduce((sum, item) => sum + item.coverageRatio, 0) / total) * 1000,
    ) / 1000;
  const designCoverage = result.designCoverageRatio;
  const requirementScore = requirementCoverage * 100;
  const designScore = designCoverage * 100;
  const score = Math.round(((requirementScore + designScore) / 2) * 10) / 10;
  const counts = {
    total: coverages.length,
    satisfied: coverages.filter((item) => item.status === "satisfied").length,
    partial: coverages.filter((item) => item.status === "partial").length,
    missing: coverages.filter((item) => item.status === "missing").length,
    mismatch: coverages.filter((item) => item.status === "mismatch").length,
    divergent: coverages.filter((item) => item.status === "divergent").length,
  };
  const bucket = (key: string, list: Coverage[]) => {
    const totalItems = list.length;
    const covered = list.filter((item) => item.status === "satisfied").length;
    const partial = list.filter((item) => item.status === "partial").length;
    const missing = list.filter((item) => item.status === "missing").length;
    const other = totalItems - covered - partial - missing;
    const bucketScore =
      totalItems === 0
        ? 0
        : Math.round(
            (list.reduce((sum, item) => sum + item.coverageRatio, 0) / totalItems) * 1000,
          ) / 10;
    return {
      key,
      total: totalItems,
      satisfied: covered,
      partial,
      missing,
      other,
      score: bucketScore,
    };
  };
  const subsystems = [...new Set(coverages.map((item) => item.sourceSubsystem))];
  const types = [...new Set(coverages.map((item) => item.sourceType))];
  return {
    score,
    requirementCoverage,
    designCoverage,
    designCovered: result.designCovered,
    designTotal: result.designTotal,
    counts,
    gate:
      counts.mismatch > 0
        ? "fail"
        : counts.missing > 0 || counts.partial > 0
          ? "warn"
          : "pass",
    bySubsystem: subsystems.map((subsystem) =>
      bucket(subsystem, coverages.filter((item) => item.sourceSubsystem === subsystem)),
    ),
    byType: types.map((type) =>
      bucket(`需求·${type}`, coverages.filter((item) => item.sourceType === type)),
    ),
    byLevel: {
      requirement_design: { total: coverages.length, score: requirementScore },
      design_code: { total: 0, score: 0 },
    },
    findings: {
      p0: coverages.filter((item) => item.severity === "P0").length,
      p1: coverages.filter((item) => item.severity === "P1").length,
      p2: coverages.filter((item) => item.severity === "P2").length,
    },
  };
}

function atomStatus(links: AtomicLink[]): AtomCoverage["status"] {
  if (links.some((link) => link.status === "conflicting")) return "conflicting";
  if (links.some((link) => link.status === "covered")) return "covered";
  if (links.some((link) => link.status === "partial")) return "partial";
  return "missing";
}

function severityForStatus(status: Coverage["status"]): Coverage["severity"] {
  if (status === "mismatch") return "P0";
  if (status === "partial" || status === "missing") return "P1";
  if (status === "divergent") return "P2";
  return "none";
}

function contributionFor(
  design: DesignUnit,
  atoms: RequirementAtom[],
  links: AtomicLink[],
): DesignContribution {
  const covered = new Set<string>();
  const partial = new Set<string>();
  const conflicting = new Set<string>();
  let evidence = "";
  let confidence = 0;
  for (const link of links) {
    if (link.designId !== design.id) continue;
    if (link.status === "covered") covered.add(link.atomId);
    else if (link.status === "partial") partial.add(link.atomId);
    else conflicting.add(link.atomId);
    confidence = Math.max(confidence, link.confidence);
    if (link.evidence && evidence.length < 800) {
      evidence = `${evidence}${evidence ? "\n" : ""}${link.evidence}`;
    }
  }
  const atomCount = Math.max(atoms.length, 1);
  return {
    designId: design.id,
    designCode: design.code,
    designName: design.name,
    coveredAtomIds: [...covered],
    partialAtomIds: [...partial],
    conflictingAtomIds: [...conflicting],
    contributionRatio:
      Math.round(((covered.size + 0.5 * partial.size) / atomCount) * 1000) / 1000,
    evidence: evidence.slice(0, 800),
    confidence: Math.round(confidence * 100) / 100,
  };
}

/**
 * 构建需求级 Coverage 和设计覆盖统计。
 *
 * 只使用传入的 links；未知 design/atom 会被忽略，不会凭空生成设计贡献。
 */
export function buildCoverages(
  campaignId: string,
  requirements: Requirement[],
  atoms: RequirementAtom[],
  links: AtomicLink[],
  designs: DesignUnit[],
): CoverageBuildResult {
  const designById = new Map(designs.map((design) => [design.id, design]));
  const atomById = new Map(atoms.map((atom) => [atom.id, atom]));
  const validLinks = links.filter(
    (link) => atomById.has(link.atomId) && designById.has(link.designId),
  );
  const linkedDesignIds = new Set(validLinks.map((link) => link.designId));
  const requirementCoverages: Coverage[] = [];

  for (const requirement of requirements) {
    const requirementAtoms = atoms.filter((atom) => atom.requirementId === requirement.id);
    const atomCoverages: AtomCoverage[] = requirementAtoms.map((atom) => {
      const atomLinks = validLinks.filter((link) => link.atomId === atom.id);
      const status = atomStatus(atomLinks);
      return {
        atomId: atom.id,
        text: atom.text,
        status,
        coveredBy: [
          ...new Set(
            atomLinks
              .map((link) => designById.get(link.designId)?.code)
              .filter((code): code is string => Boolean(code)),
          ),
        ],
      };
    });
    const total = Math.max(atomCoverages.length, 1);
    const covered = atomCoverages.filter((item) => item.status === "covered").length;
    const partial = atomCoverages.filter((item) => item.status === "partial").length;
    const conflicting = atomCoverages.filter((item) => item.status === "conflicting").length;
    const coverageRatio = Math.round(((covered + 0.5 * partial) / total) * 1000) / 1000;
    const status: Coverage["status"] =
      conflicting > 0
        ? "mismatch"
        : covered === atomCoverages.length && atomCoverages.length > 0
          ? "satisfied"
          : covered > 0 || partial > 0
            ? "partial"
            : "missing";
    const contributions = [...linkedDesignIds]
      .map((designId) => designById.get(designId))
      .filter((design): design is DesignUnit => Boolean(design))
      .map((design) =>
        contributionFor(
          design,
          requirementAtoms,
          validLinks.filter((link) => link.requirementId === requirement.id),
        ),
      )
      .filter(
        (contribution) =>
          contribution.coveredAtomIds.length ||
          contribution.partialAtomIds.length ||
          contribution.conflictingAtomIds.length,
      );
    const gaps = atomCoverages
      .filter((item) => item.status !== "covered")
      .map((item) => `${item.status === "partial" ? "部分覆盖" : item.status === "conflicting" ? "冲突" : "未覆盖"}：${item.text}`)
      .slice(0, 8);
    const confidence =
      atomCoverages.length === 0
        ? 0
        : Math.round(
            (contributions.reduce((sum, item) => sum + item.confidence, 0) /
              Math.max(contributions.length, 1)) *
              100,
          ) / 100;
    requirementCoverages.push({
      id: newId("cov"),
      campaignId,
      level: "requirement_design",
      sourceId: requirement.id,
      sourceCode: requirement.code,
      sourceName: requirement.title,
      sourceType: requirement.type,
      sourceSubsystem: requirement.subsystem,
      targetIds: contributions.map((item) => item.designId),
      targetCodes: contributions.map((item) => item.designCode),
      targetNames: contributions.map((item) => item.designName),
      status,
      confidence,
      severity: severityForStatus(status),
      rationale:
        status === "satisfied"
          ? "全部原子需求均被设计覆盖。"
          : `覆盖 ${covered}/${atomCoverages.length} 条原子需求，部分 ${partial} 条，冲突 ${conflicting} 条。`,
      evidence: contributions
        .map((item) => item.evidence)
        .filter(Boolean)
        .join("\n")
        .slice(0, 800),
      gaps,
      suggestions: status === "satisfied" ? "" : "补齐未覆盖原子需求或补充设计能力。",
      method: "llm",
      reviewStatus: "pending",
      reviewNote: "",
      coverageRatio,
      atomCoverages,
      designContributions: contributions,
      createdAt: nowIso(),
    });
  }

  return {
    requirementCoverages,
    designCovered: linkedDesignIds.size,
    designTotal: designs.length,
    designCoverageRatio:
      designs.length === 0 ? 0 : Math.round((linkedDesignIds.size / designs.length) * 1000) / 1000,
  };
}
