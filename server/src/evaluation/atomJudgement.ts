/**
 * LLM 原子实现判定。
 *
 * 每批默认 8 个 atom；每个 atom 只允许引用自己的候选设计。LLM 失败直接
 * 抛错，不使用规则回退；候选外的 designId 和非法状态会被丢弃并记录 warning。
 */

import type { DesignUnit, RequirementAtom } from "../domain/types.js";
import type { AtomicLink } from "../domain/types.js";
import type { ChatMessage, ChatOptions } from "../llm/client.js";
import { newId, nowIso } from "../util/id.js";

const PROMPT_VERSION = "atom-judge-v1";
const DEFAULT_BATCH_SIZE = 8;

export interface AtomJudgementInput {
  atom: RequirementAtom;
  requirementTitle: string;
  candidates: DesignUnit[];
}

export interface AtomJudgementResult {
  links: AtomicLink[];
  warnings: string[];
}

export interface AtomJudgementOptions {
  batchSize?: number;
}

export interface AtomJudgementClient {
  chatJson<T>(messages: ChatMessage[], options?: ChatOptions): Promise<T>;
}

interface RawImplementation {
  designId?: string;
  status?: string;
  confidence?: number | string;
  evidence?: string;
}

interface RawAtomItem {
  atomId?: string;
  implementations?: RawImplementation[];
}

interface RawJudgement {
  items?: RawAtomItem[];
  atoms?: RawAtomItem[];
}

const STATUSES = new Set(["covered", "partial", "conflicting"]);

const SYSTEM = `你是软件质量评价专家，负责判断候选设计单元是否实现了给定原子需求。
只依据提供的设计文本判断，不得假设未展示的实现。
对每个 atom：
1. designId 只能从该 atom 的 candidateDesignIds 中选择；
2. status 只能是 covered、partial、conflicting；
3. 没有实现时 implementations 返回空数组；
4. evidence 必须引用候选设计的原文片段，不超过 120 字；
5. 不要输出 missing；没有实现就用空数组。
只输出 JSON：{"items":[{"atomId":"atm_...","implementations":[{"designId":"dsg_...","status":"covered","confidence":0.9,"evidence":"..."}]}]}`;

/** 读取 ATOM_JUDGE_BATCH_SIZE，默认 8。 */
export function atomJudgeBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.ATOM_JUDGE_BATCH_SIZE ?? DEFAULT_BATCH_SIZE);
  if (!Number.isInteger(value) || value < 1) return DEFAULT_BATCH_SIZE;
  return Math.min(20, value);
}

function batchMessages(batch: AtomJudgementInput[]): ChatMessage[] {
  const designs = new Map<string, DesignUnit>();
  for (const input of batch) {
    for (const design of input.candidates) designs.set(design.id, design);
  }
  return [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: JSON.stringify({
        atoms: batch.map((input) => ({
          atomId: input.atom.id,
          text: input.atom.text,
          candidateDesignIds: input.candidates.map((design) => design.id),
        })),
        designs: [...designs.values()].map((design) => ({
          id: design.id,
          code: design.code,
          name: design.name,
          summary: design.summary,
          description: design.description.slice(0, 800),
          interface: design.interfaceText,
          input: design.input,
          output: design.output,
          capabilities: design.capabilities,
        })),
      }),
    },
  ];
}

function normalizeConfidence(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.5;
  return Math.max(0, Math.min(1, number));
}

/**
 * 批量判定原子实现。
 *
 * 每批一次 LLM 调用；某一批失败会抛错，不生成规则链接。
 */
export async function judgeAtomImplementations(
  campaignId: string,
  projectId: string,
  inputs: AtomJudgementInput[],
  client: AtomJudgementClient,
  options: AtomJudgementOptions = {},
): Promise<AtomJudgementResult> {
  const links: AtomicLink[] = [];
  const warnings: string[] = [];
  if (!inputs.length) return { links, warnings };
  const batchSize = Math.max(1, Math.min(options.batchSize ?? atomJudgeBatchSize(), 20));

  for (let start = 0; start < inputs.length; start += batchSize) {
    const batch = inputs.slice(start, start + batchSize);
    const byAtom = new Map(batch.map((input) => [input.atom.id, input]));
    let raw: RawJudgement;
    try {
      raw = await client.chatJson<RawJudgement>(batchMessages(batch), {
        temperature: 0,
        maxTokens: 4096,
      });
    } catch (error) {
      throw new Error(`LLM 原子判定失败：${(error as Error).message}`);
    }

    const items = Array.isArray(raw.items) ? raw.items : Array.isArray(raw.atoms) ? raw.atoms : [];
    for (const item of items) {
      const atomId = String(item.atomId ?? "");
      const input = byAtom.get(atomId);
      if (!input) {
        warnings.push(`LLM 返回未知 atomId：${atomId}`);
        continue;
      }
      const allowed = new Set(input.candidates.map((design) => design.id));
      const seen = new Set<string>();
      for (const implementation of item.implementations ?? []) {
        const designId = String(implementation.designId ?? "");
        const status = String(implementation.status ?? "");
        if (!allowed.has(designId)) {
          warnings.push(`丢弃候选外设计：${designId}`);
          continue;
        }
        if (!STATUSES.has(status)) {
          warnings.push(`丢弃非法状态：${status}`);
          continue;
        }
        if (seen.has(designId)) continue;
        seen.add(designId);
        links.push({
          id: newId("lnk"),
          campaignId,
          projectId,
          atomId,
          requirementId: input.atom.requirementId,
          designId,
          status: status as AtomicLink["status"],
          confidence: normalizeConfidence(implementation.confidence),
          evidence: String(implementation.evidence ?? "").slice(0, 500),
          method: "llm",
          createdAt: nowIso(),
        });
      }
    }
  }
  return { links, warnings };
}

export { PROMPT_VERSION };
