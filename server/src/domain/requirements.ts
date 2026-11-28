/**
 * 新 Requirement 生成器。
 *
 * 只负责把原始 RequirementPoint 转成领域 Requirement；不生成原子、不写库。
 * 旧 RequirementUnit 管线暂时保留，等 Repository/API 切换后删除。
 */

import type { RequirementPoint, RequirementType } from "../types.js";
import type { Requirement } from "./types.js";
import { newId, nowIso } from "../util/id.js";
import { cleanText, extractKeywords, firstSentences } from "../util/text.js";

const REQUIREMENT_TYPE_PREFIX: Record<RequirementType, string> = {
  功能需求: "FR",
  性能需求: "PERF",
  "页面/人机交互需求": "UI",
  接口需求: "IF",
  数据需求: "DATA",
  环境需求: "ENV",
  安全保密需求: "SEC",
  设计实现约束: "CON",
  验收交付需求: "DEL",
  质量属性需求: "QA",
  元数据需求: "META",
  用例需求: "UC",
  其他需求: "OTH",
};

export interface RequirementFields {
  title?: string;
  type?: RequirementType;
  subsystem?: string;
  summary?: string;
  keywords?: string[];
}

export interface RequirementContext {
  projectId: string;
  documentId: string;
  id?: string;
}

function previewTitle(text: string): string {
  return firstSentences(text, 64);
}

function fallbackType(): RequirementType {
  return "其他需求";
}

/**
 * 将需求点转换为新 Requirement。
 *
 * 保留原文、位置和章节路径；原子列表初始为空，由后续原子生成步骤填充。
 * 不产生 obligations 字段。
 */
export function requirementFromPoint(
  point: RequirementPoint,
  context: RequirementContext,
  fields: RequirementFields = {},
  origin: "rule" | "llm" = "rule",
): Requirement {
  const sourceText = point.description || point.detail || point.text;
  const detail = point.detail;
  const title = cleanText(fields.title || "").slice(0, 120) || previewTitle(sourceText);
  const type = fields.type ?? fallbackType();
  const subsystem = cleanText(fields.subsystem || "").slice(0, 80) || "全局";
  const now = nowIso();
  return {
    id: context.id ?? newId("req"),
    projectId: context.projectId,
    documentId: context.documentId,
    code: "",
    type,
    subsystem,
    title,
    summary: cleanText(fields.summary || "").slice(0, 200) || firstSentences(detail || sourceText, 120),
    description: point.description || point.detail || point.text,
    detail,
    testSpec: point.testSpec,
    chapter: point.chapter,
    chapterPath: point.chapterPath,
    sourceLocation: point.location,
    sourceId: point.sourceId,
    parentSourceId: point.parentSourceId,
    confidence: point.confidence,
    origin: point.origin ?? origin,
    reviewStatus: "pending",
    reviewNote: "",
    atomIds: [],
    atomCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

/** 按需求类型分配 SRS 编码，保持与旧管线相同的编码规则。 */
export function assignRequirementCodes(requirements: Requirement[]): Requirement[] {
  const counters = new Map<RequirementType, number>();
  for (const requirement of requirements) {
    const seq = (counters.get(requirement.type) ?? 0) + 1;
    counters.set(requirement.type, seq);
    requirement.code = `SRS-${REQUIREMENT_TYPE_PREFIX[requirement.type] ?? "OTH"}-${String(seq).padStart(3, "0")}`;
  }
  return requirements;
}

/** 为规则候选生成 Requirement（不调用 LLM）。 */
export function buildFallbackRequirements(
  points: RequirementPoint[],
  context: Pick<RequirementContext, "projectId" | "documentId">,
): Requirement[] {
  return assignRequirementCodes(
    points
      .filter((point) => point.judged && point.accepted)
      .map((point) => requirementFromPoint(point, context)),
  );
}
