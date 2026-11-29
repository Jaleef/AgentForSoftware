/**
 * 原子需求生成。
 *
 * 输入 Requirement 与原子草稿，输出可持久化的 RequirementAtom[]。
 * 规则：
 * - 同一父需求内按规范化文本精确去重；
 * - 不同父需求的相似原子不合并；
 * - sourceQuote 优先使用草稿，否则从原文中找最接近的句子；
 * - 原子 ID 与父需求、序号和文本绑定，重复生成尽量稳定。
 */

import type { Requirement, RequirementAtom } from "./types.js";
import { sha256, nowIso } from "../util/id.js";
import { cleanText, overlapScore, splitSentences, tokenSet } from "../util/text.js";

export interface RequirementAtomDraft {
  text: string;
  sourceQuote?: string;
}

const MAX_ATOMS = 12;
const MIN_TEXT_LENGTH = 3;
const SOURCE_MATCH_THRESHOLD = 0.25;

function sourceSentences(requirement: Requirement): string[] {
  return splitSentences(
    [
      requirement.description,
      requirement.detail,
      requirement.summary,
      requirement.title,
    ]
      .filter(Boolean)
      .join("\n"),
  )
    .map((sentence) => cleanText(sentence))
    .filter((sentence) => sentence.length >= MIN_TEXT_LENGTH);
}

/** 从原文中找与原子最接近的句子；找不到时返回空字符串。 */
export function findSourceQuote(requirement: Requirement, atomText: string): string {
  const sentences = sourceSentences(requirement);
  if (!sentences.length) return "";
  const query = tokenSet(atomText);
  let best = "";
  let bestScore = 0;
  for (const sentence of sentences) {
    const score = overlapScore(query, tokenSet(sentence));
    if (score > bestScore) {
      best = sentence;
      bestScore = score;
    }
  }
  return bestScore >= SOURCE_MATCH_THRESHOLD ? best : "";
}

function atomId(requirementId: string, ordinal: number, text: string): string {
  const digest = sha256(`${requirementId}|${ordinal}|${text.toLowerCase()}`).slice(0, 16);
  return `atm_${digest}`;
}

/**
 * 纯组装：把已通过 LLM 和原文校验的草稿转成 RequirementAtom[]。
 *
 * 不调用 LLM、不做兜底、不写数据库。对外生成入口是
 * llm/atomSplit.ts 的 buildRequirementAtoms()。
 */
export function assembleRequirementAtoms(
  requirement: Requirement,
  drafts: RequirementAtomDraft[],
): RequirementAtom[] {
  const seen = new Set<string>();
  const atoms: RequirementAtom[] = [];
  const now = nowIso();

  for (const draft of drafts) {
    if (atoms.length >= MAX_ATOMS) break;
    const text = cleanText(draft.text).slice(0, 240);
    if (text.length < MIN_TEXT_LENGTH) continue;
    const normalized = text.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const ordinal = atoms.length + 1;
    const quote =
      cleanText(draft.sourceQuote || "").slice(0, 500) ||
      findSourceQuote(requirement, text) ||
      text;
    atoms.push({
      id: atomId(requirement.id, ordinal, text),
      projectId: requirement.projectId,
      requirementId: requirement.id,
      ordinal,
      text,
      sourceQuote: quote,
      chapter: requirement.chapter,
      chapterPath: requirement.chapterPath,
      sourceLocation: requirement.sourceLocation,
      sourceId: requirement.sourceId,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (!atoms.length) {
    throw new Error("没有可用的原子需求：LLM 未返回有效原子。");
  }
  return atoms;
}

/** 把原子结果回填到父需求。 */
export function applyRequirementAtoms(
  requirement: Requirement,
  atoms: RequirementAtom[],
): Requirement {
  return {
    ...requirement,
    atomIds: atoms.map((atom) => atom.id),
    atomCount: atoms.length,
    updatedAt: nowIso(),
  };
}
