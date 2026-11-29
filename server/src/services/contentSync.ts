/**
 * 文档整理结果 → 新内容表。
 *
 * 旧 LLM Agent 仍负责候选判定和字段生成；本服务负责把结果映射成
 * Requirement/RequirementAtom/DesignUnit，生成 embedding 并写入四表。
 * LLM 或 embedding 不可用直接抛错，不写规则回退结果。
 */

import type { Pool } from "pg";
import type {
  DesignPoint,
  RequirementPoint,
  RequirementUnit as LegacyRequirement,
  DesignUnit as LegacyDesign,
} from "../types.js";
import type { Requirement, RequirementAtom, DesignUnit } from "../domain/types.js";
import { requirementFromPoint } from "../domain/requirements.js";
import { assembleRequirementAtoms, applyRequirementAtoms } from "../domain/requirementAtoms.js";
import { designFromPoint } from "../domain/designs.js";
import { splitRequirementAtomsBatch } from "../llm/atomSplit.js";
import type { LlmClient } from "../llm/client.js";
import { embedRequirementAtomsFromConfig } from "../domain/atomEmbedding.js";
import { embedDesignUnitsFromConfig } from "../domain/designEmbedding.js";
import {
  listDesignUnits,
  listRequirementAtoms,
  listRequirements,
  replaceDocumentDesignUnits,
  replaceDocumentRequirements,
  saveRequirementAtoms,
} from "../storage/contentRepository.js";

export interface RequirementContentSyncResult {
  requirements: Requirement[];
  atoms: RequirementAtom[];
}

async function manualRequirements(pool: Pool, projectId: string, documentId: string): Promise<Requirement[]> {
  return (await listRequirements(pool, projectId)).filter(
    (item) => item.documentId === documentId && item.origin === "manual",
  );
}

async function manualDesigns(pool: Pool, projectId: string, documentId: string): Promise<DesignUnit[]> {
  return (await listDesignUnits(pool, projectId)).filter(
    (item) => item.documentId === documentId && item.origin === "manual",
  );
}

/**
 * 同步需求文档：生成 Requirement + Atoms + embedding，保留手工需求。
 */
export async function syncRequirementContent(
  pool: Pool,
  projectId: string,
  documentId: string,
  points: RequirementPoint[],
  units: LegacyRequirement[],
  client: LlmClient,
): Promise<RequirementContentSyncResult> {
  const manual = await manualRequirements(pool, projectId, documentId);
  if (units.some((unit) => unit.structureOrigin === "rule")) {
    throw new Error("需求生成包含规则回退结果，已拒绝写入；请检查 LLM 输出。");
  }
  const generated: Requirement[] = [];
  for (const unit of units) {
    const point = unit.pointId ? points.find((item) => item.id === unit.pointId) : undefined;
    if (!point) continue;
    const requirement = requirementFromPoint(
      point,
      { projectId, documentId },
      {
        title: unit.title,
        type: unit.type,
        subsystem: unit.subsystem,
        summary: unit.summary,
        keywords: unit.keywords,
      },
      "llm",
    );
    requirement.code = unit.code;
    requirement.reviewStatus = unit.reviewStatus;
    requirement.reviewNote = unit.reviewNote;
    generated.push(requirement);
  }
  if (!generated.length) throw new Error("LLM 未生成可写入的需求单元。");

  const split = await splitRequirementAtomsBatch(generated, client);
  const all: Requirement[] = [];
  const allAtoms: RequirementAtom[] = [];
  for (const requirement of generated) {
    const result = split.get(requirement.id);
    if (!result || result.error) {
      throw new Error(`原子拆分失败（${requirement.code}）：${result?.error ?? "无结果"}`);
    }
    const atoms = assembleRequirementAtoms(requirement, result.drafts);
    const embedded = await embedRequirementAtomsFromConfig(requirement, atoms);
    all.push(applyRequirementAtoms(requirement, embedded));
    allAtoms.push(...embedded);
  }
  all.push(...manual);
  if (manual.length) {
    const existingAtoms = await listRequirementAtoms(pool, projectId);
    allAtoms.push(...existingAtoms.filter((atom) => manual.some((item) => item.id === atom.requirementId)));
  }
  await replaceDocumentRequirements(pool, projectId, documentId, all);
  await saveRequirementAtoms(pool, allAtoms);
  return { requirements: all, atoms: allAtoms };
}

/**
 * 同步设计文档：生成 DesignUnit + embedding，保留手工设计。
 */
export async function syncDesignContent(
  pool: Pool,
  projectId: string,
  documentId: string,
  points: DesignPoint[],
  units: LegacyDesign[],
): Promise<DesignUnit[]> {
  const manual = await manualDesigns(pool, projectId, documentId);
  if (units.some((unit) => unit.structureOrigin === "rule")) {
    throw new Error("设计生成包含规则回退结果，已拒绝写入；请检查 LLM 输出。");
  }
  const generated: DesignUnit[] = [];
  for (const unit of units) {
    const point = unit.pointId ? points.find((item) => item.id === unit.pointId) : undefined;
    if (!point) continue;
    const design = designFromPoint(
      point,
      { projectId, documentId },
      {
        name: unit.name,
        type: unit.type,
        subsystem: unit.subsystem,
        summary: unit.summary,
        capabilities: unit.obligations,
        keywords: unit.keywords,
      },
      "llm",
    );
    design.code = unit.code;
    design.reviewStatus = unit.reviewStatus;
    design.reviewNote = unit.reviewNote;
    generated.push(design);
  }
  if (!generated.length) throw new Error("LLM 未生成可写入的设计单元。");
  const embedded = await embedDesignUnitsFromConfig([...generated, ...manual]);
  await replaceDocumentDesignUnits(pool, projectId, documentId, embedded);
  return embedded;
}
