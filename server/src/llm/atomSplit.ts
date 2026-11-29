/**
 * LLM 原子需求批量拆分。
 *
 * 默认每批 12 条 Requirement，一次 LLM 调用返回每个 requirement 的原子。
 * LLM 负责判断边界；服务端负责限制数量、校验 sourceQuote 必须来自原文，
 * 并在失败或没有有效原子时回退到原句拆分。
 */

import type { Requirement, RequirementAtom } from "../domain/types.js";
import {
  assembleRequirementAtoms,
  findSourceQuote,
  type RequirementAtomDraft,
} from "../domain/requirementAtoms.js";
import type { ChatMessage, ChatOptions } from "./client.js";
import { cleanText } from "../util/text.js";

const PROMPT_VERSION = "atom-split-v2";
const DEFAULT_BATCH_SIZE = 12;
const MAX_SOURCE_CHARS = 2000;
const MAX_ATOMS_PER_REQUIREMENT = 12;

export interface AtomSplitClient {
  chatJson<T>(messages: ChatMessage[], options?: ChatOptions): Promise<T>;
}

export interface AtomSplitResult {
  drafts: RequirementAtomDraft[];
  warnings: string[];
  error?: string;
}

export class AtomSplitError extends Error {
  warnings: string[];
  constructor(message: string, warnings: string[] = []) {
    super(message);
    this.name = "AtomSplitError";
    this.warnings = warnings;
  }
}

export interface AtomSplitOptions {
  batchSize?: number;
}

interface RawAtom {
  text?: string;
  sourceQuote?: string;
  quote?: string;
}

interface RawRequirementAtoms {
  requirementId?: string;
  atoms?: RawAtom[];
  items?: RawAtom[];
}

interface RawAtomSplitBatch {
  items?: RawRequirementAtoms[];
  requirements?: RawRequirementAtoms[];
}

/** 读取并校验 ATOM_SPLIT_BATCH_SIZE，默认 12。 */
export function atomSplitBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.ATOM_SPLIT_BATCH_SIZE ?? DEFAULT_BATCH_SIZE);
  if (!Number.isInteger(value) || value < 1) return DEFAULT_BATCH_SIZE;
  return Math.min(20, value);
}

const SYSTEM = `你是软件需求分析师。你会收到一批需求，请分别把每条需求拆成可独立核验的原子需求。
只输出 JSON，不要输出解释。
要求：
1. 每个原子只表达一个可验证的要求；
2. 原子文本可以改写以求清晰，但 sourceQuote 必须是该需求原文中的连续片段，不得编造；
3. 不要产生同义重复原子；
4. 每条需求最多 12 个原子；
5. 必须为每条输入需求返回一个 item，没有可拆分内容时 atoms 返回空数组；
6. 只输出：{"items":[{"requirementId":"req_...","atoms":[{"text":"...","sourceQuote":"..."}]}]}`;

function sourceText(requirement: Requirement): string {
  return [requirement.description, requirement.detail]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_SOURCE_CHARS);
}

function groundedQuote(source: string, quote: string): string {
  const cleaned = cleanText(quote).slice(0, 500);
  if (cleaned.length < 3) return "";
  return cleanText(source).includes(cleaned) ? cleaned : "";
}

function errorResult(warning: string): AtomSplitResult {
  return { drafts: [], warnings: [warning], error: warning };
}

function processCandidates(
  requirement: Requirement,
  source: string,
  candidates: RawAtom[],
): AtomSplitResult {
  const warnings: string[] = [];
  const drafts: RequirementAtomDraft[] = [];
  for (const candidate of candidates) {
    if (drafts.length >= MAX_ATOMS_PER_REQUIREMENT) break;
    const text = cleanText(candidate.text || "").slice(0, 240);
    if (!text) continue;
    const quote = groundedQuote(source, candidate.sourceQuote || candidate.quote || "");
    if (!quote) {
      const matched = findSourceQuote(requirement, text);
      if (!matched) {
        warnings.push(`丢弃无法回溯到原文的原子：${text.slice(0, 40)}`);
        continue;
      }
      drafts.push({ text, sourceQuote: matched });
      continue;
    }
    drafts.push({ text, sourceQuote: quote });
  }
  if (!drafts.length) {
    return {
      drafts: [],
      warnings: [...warnings, "LLM 未返回可回溯到原文的原子。"],
      error: "LLM 未返回可回溯到原文的原子。",
    };
  }
  return { drafts, warnings };
}

function batchMessages(requirements: Requirement[]): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: JSON.stringify({
        requirements: requirements.map((requirement) => ({
          requirementId: requirement.id,
          code: requirement.code,
          title: requirement.title,
          summary: requirement.summary,
          source: sourceText(requirement),
        })),
      }),
    },
  ];
}

/**
 * 批量拆分 Requirement。
 *
 * 每批一次 LLM 调用。返回值按 requirement.id 索引；每条需求独立回退，
 * 不会因为同批某条需求失败而影响其他需求。
 */
export async function splitRequirementAtomsBatch(
  requirements: Requirement[],
  client: AtomSplitClient,
  options: AtomSplitOptions = {},
): Promise<Map<string, AtomSplitResult>> {
  const results = new Map<string, AtomSplitResult>();
  if (!requirements.length) return results;
  const batchSize = Math.max(
    1,
    Math.min(options.batchSize ?? atomSplitBatchSize(), 20),
  );

  for (let start = 0; start < requirements.length; start += batchSize) {
    const batch = requirements.slice(start, start + batchSize);
    const sources = new Map(batch.map((requirement) => [requirement.id, sourceText(requirement)]));

    let raw: RawAtomSplitBatch;
    try {
      raw = await client.chatJson<RawAtomSplitBatch>(batchMessages(batch), {
        temperature: 0,
        maxTokens: 8192,
      });
    } catch (error) {
      const warning = `LLM 原子批量拆分失败：${(error as Error).message}`;
      for (const requirement of batch) results.set(requirement.id, errorResult(warning));
      continue;
    }

    const items = Array.isArray(raw.items)
      ? raw.items
      : Array.isArray(raw.requirements)
        ? raw.requirements
        : [];
    const byId = new Map(
      items
        .filter((item) => item.requirementId)
        .map((item) => [String(item.requirementId), item]),
    );
    for (const requirement of batch) {
      const item = byId.get(requirement.id);
      if (!item) {
        results.set(requirement.id, errorResult("LLM 未返回该需求的原子。"));
        continue;
      }
      const candidates = Array.isArray(item.atoms) ? item.atoms : Array.isArray(item.items) ? item.items : [];
      const source = sources.get(requirement.id) ?? "";
      results.set(
        requirement.id,
        source.trim()
          ? processCandidates(requirement, source, candidates)
          : errorResult("需求没有可拆分原文。"),
      );
    }
  }
  return results;
}

/** 单条需求的入口，内部走同一批量实现。 */
export async function splitRequirementAtoms(
  requirement: Requirement,
  client: AtomSplitClient,
): Promise<AtomSplitResult> {
  const results = await splitRequirementAtomsBatch([requirement], client, { batchSize: 1 });
  return results.get(requirement.id) ?? errorResult("LLM 未返回该需求的原子。");
}

/**
 * LLM-only 原子生成入口。
 *
 * 必须先通过 LLM 拆分和原文校验，再调用纯组装函数；没有 LLM、LLM 失败
 * 或没有任何可回溯原子时直接抛错，不使用正则兜底。
 */
export async function buildRequirementAtoms(
  requirement: Requirement,
  client: AtomSplitClient,
): Promise<RequirementAtom[]> {
  const result = await splitRequirementAtoms(requirement, client);
  if (result.error) throw new AtomSplitError(result.error, result.warnings);
  return assembleRequirementAtoms(requirement, result.drafts);
}

export { PROMPT_VERSION };
