/**
 * 新 DesignUnit 生成器。
 *
 * 只做领域映射：DesignPoint + LLM 生成字段 → DesignUnit。
 * 旧 obligations 统一改名为 capabilities；不在领域层拆设计原子。
 */

import type { DesignPoint, DesignUnitType } from "../types.js";
import type { DesignUnit } from "./types.js";
import { newId, nowIso } from "../util/id.js";
import { cleanText, extractKeywords, firstSentences } from "../util/text.js";

const DESIGN_TYPE_PREFIX: Record<DesignUnitType, string> = {
  模块: "MOD",
  子功能: "FUN",
  数据表: "DB",
  页面: "PAGE",
};

export interface DesignFields {
  name?: string;
  type?: DesignUnitType;
  subsystem?: string;
  summary?: string;
  capabilities?: string[];
  keywords?: string[];
}

export interface DesignContext {
  projectId: string;
  documentId: string;
  id?: string;
}

/**
 * 把设计点转换为新 DesignUnit。
 *
 * sourceQuote 保留设计原文片段；capabilities 来自 LLM/规则整理结果，不再
 * 使用 obligations 这个旧名称。
 */
export function designFromPoint(
  point: DesignPoint,
  context: DesignContext,
  fields: DesignFields = {},
  origin: "rule" | "llm" = "rule",
): DesignUnit {
  const type: DesignUnitType =
    fields.type ?? (point.kind === "database" ? "数据表" : point.typeHint || "模块");
  const name = cleanText(fields.name || point.name || "未命名设计单元").slice(0, 160);
  const description = point.description || point.text || name;
  const sourceQuote = cleanText(point.description || point.detail || point.text || name).slice(0, 500);
  const now = nowIso();
  return {
    id: context.id ?? newId("dsg"),
    projectId: context.projectId,
    documentId: context.documentId,
    code: "",
    type,
    subsystem: cleanText(fields.subsystem || "").slice(0, 80) || "全局",
    name,
    summary: cleanText(fields.summary || "").slice(0, 240) || firstSentences(description, 160),
    description,
    detail: point.detail,
    sourceQuote,
    interfaceText: point.interfaceText,
    input: point.input,
    output: point.output,
    capabilities: (fields.capabilities ?? [])
      .map((item) => cleanText(item).slice(0, 240))
      .filter((item) => item.length >= 3)
      .slice(0, 12),
    fields: point.fields,
    keywords: fields.keywords?.length
      ? fields.keywords.slice(0, 20)
      : extractKeywords(`${name} ${description} ${point.interfaceText}`, 18),
    chapter: point.chapter,
    chapterPath: point.chapterPath,
    sourceLocation: point.location,
    sourceId: point.sourceId,
    parentSourceId: point.parentSourceId,
    confidence: point.confidence,
    origin: point.origin ?? origin,
    reviewStatus: "pending",
    reviewNote: "",
    createdAt: now,
    updatedAt: now,
  };
}

/** 按设计类型分配 SDD 编码，保持旧管线规则。 */
export function assignDesignCodes(units: DesignUnit[]): DesignUnit[] {
  const counters = new Map<DesignUnitType, number>();
  return units.map((unit) => {
    const seq = (counters.get(unit.type) ?? 0) + 1;
    counters.set(unit.type, seq);
    const prefix = DESIGN_TYPE_PREFIX[unit.type] ?? "MOD";
    return { ...unit, code: `SDD-${prefix}-${String(seq).padStart(3, "0")}` };
  });
}
