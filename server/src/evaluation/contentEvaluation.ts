/**
 * 新内容评价链路。
 *
 * RequirementAtoms → pgvector + BM25 → Top 4 设计 → LLM 判定 → AtomicLink
 * → Coverage → CampaignSummary。
 *
 * LLM、embedding 或内容缺失时直接失败，不回退启发式。
 */

import type { Pool } from "pg";
import type { CampaignSummary } from "../types.js";
import type {
  AtomicLink,
  Coverage,
  DesignUnit,
  Requirement,
  RequirementAtom,
} from "../domain/types.js";
import type { LlmClient } from "../llm/client.js";
import {
  buildPostgresAtomRetriever,
  type AtomRetriever,
} from "./atomRetriever.js";
import {
  judgeAtomImplementations,
  type AtomJudgementInput,
} from "./atomJudgement.js";
import { buildCampaignSummary, buildCoverages } from "./coverage.js";
import { replaceAtomicLinks } from "../storage/contentRepository.js";

export interface ContentEvaluationOptions {
  batchSize?: number;
  signal?: AbortSignal;
  onProgress?: (phase: string, done: number, total: number, message: string) => void;
  /** Test seam; production builds a pgvector-backed retriever. */
  retriever?: AtomRetriever;
}

export interface ContentEvaluationResult {
  links: AtomicLink[];
  coverages: Coverage[];
  summary: CampaignSummary;
  warnings: string[];
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("评价任务已取消");
}

/**
 * 执行一次原子级评价。
 *
 * 所有 requirement 必须已经有 atoms；所有 atom/design 必须有 embedding。
 */
export async function evaluateContent(
  pool: Pool,
  campaignId: string,
  projectId: string,
  requirements: Requirement[],
  atoms: RequirementAtom[],
  designs: DesignUnit[],
  client: LlmClient,
  options: ContentEvaluationOptions = {},
): Promise<ContentEvaluationResult> {
  if (!requirements.length) throw new Error("没有可评价的需求单元。");
  if (!designs.length) throw new Error("没有可评价的设计单元。");
  const warnings: string[] = [];
  const retriever =
    options.retriever ??
    buildPostgresAtomRetriever(pool, projectId, designs, {
      finalLimit: 4,
    });
  const atomsByRequirement = new Map<string, RequirementAtom[]>();
  for (const atom of atoms) {
    const list = atomsByRequirement.get(atom.requirementId) ?? [];
    list.push(atom);
    atomsByRequirement.set(atom.requirementId, list);
  }

  const inputs: AtomJudgementInput[] = [];
  let processed = 0;
  for (const requirement of requirements) {
    checkAbort(options.signal);
    const requirementAtoms = (atomsByRequirement.get(requirement.id) ?? []).sort(
      (a, b) => a.ordinal - b.ordinal,
    );
    if (!requirementAtoms.length) {
      warnings.push(`需求 ${requirement.code} 没有原子，已跳过。`);
      continue;
    }
    for (const atom of requirementAtoms) {
      const candidates = await retriever.rankAtom(atom, requirement.title);
      if (!candidates.length) {
        warnings.push(`原子 ${atom.id} 没有候选设计。`);
        continue;
      }
      inputs.push({
        atom,
        requirementTitle: requirement.title,
        candidates: candidates.map((candidate) => candidate.design),
      });
    }
    processed++;
    options.onProgress?.(
      "retrieval",
      processed,
      requirements.length,
      `已检索 ${processed}/${requirements.length} 条需求`,
    );
  }

  checkAbort(options.signal);
  options.onProgress?.("judging", 0, 1, `正在判定 ${inputs.length} 个原子…`);
  const judged = await judgeAtomImplementations(campaignId, projectId, inputs, client, {
    batchSize: options.batchSize,
  });
  warnings.push(...judged.warnings);
  checkAbort(options.signal);

  options.onProgress?.("saving", 0, 1, "正在保存原子链接…");
  const links = await replaceAtomicLinks(pool, campaignId, projectId, judged.links);
  const coverage = buildCoverages(campaignId, requirements, atoms, links, designs);
  const summary = buildCampaignSummary(coverage);
  options.onProgress?.("completed", 1, 1, "评价完成");
  return {
    links,
    coverages: coverage.requirementCoverages,
    summary,
    warnings,
  };
}
