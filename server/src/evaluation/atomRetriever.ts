/**
 * 原子级混合检索。
 *
 * 每个 RequirementAtom 独立执行：
 * - BM25（MiniSearch）
 * - Dense（余弦）
 * - RRF 融合
 * - 取 Top N（默认 4）
 *
 * 当前 Dense 在进程内计算；后续步骤会替换为 pgvector SQL，但接口不变。
 */

import MiniSearch from "minisearch";
import type { DesignUnit, RequirementAtom } from "../domain/types.js";
import { tokenize } from "../util/text.js";

const RRF_K = 60;
const DEFAULT_CANDIDATE_LIMIT = 4;
const DEFAULT_CHANNEL_LIMIT = 16;

const SEARCH_FIELDS = [
  "name",
  "capabilities",
  "interface",
  "summary",
  "description",
  "fields",
  "subsystem",
] as const;

const SEARCH_BOOST: Record<string, number> = {
  name: 3.0,
  capabilities: 2.5,
  interface: 2.0,
  summary: 1.5,
  description: 1.0,
  fields: 1.5,
  subsystem: 0.8,
};

interface SearchDocument {
  id: string;
  name: string;
  capabilities: string;
  interface: string;
  summary: string;
  description: string;
  fields: string;
  subsystem: string;
}

export interface AtomCandidate {
  design: DesignUnit;
  rrfScore: number;
  bm25Rank: number | null;
  denseRank: number | null;
}

export interface AtomRetrieverOptions {
  finalLimit?: number;
  channelLimit?: number;
}

export interface AtomRetriever {
  rankAtom(atom: RequirementAtom, requirementTitle: string): AtomCandidate[];
}

export class AtomRetrievalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AtomRetrievalError";
  }
}

/** 读取 ATOM_CANDIDATE_LIMIT，默认 4。 */
export function atomCandidateLimit(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.ATOM_CANDIDATE_LIMIT ?? DEFAULT_CANDIDATE_LIMIT);
  if (!Number.isInteger(value) || value < 1) return DEFAULT_CANDIDATE_LIMIT;
  return Math.min(20, value);
}

function searchDocument(unit: DesignUnit): SearchDocument {
  return {
    id: unit.id,
    name: unit.name,
    capabilities: unit.capabilities.join(" "),
    interface: unit.interfaceText,
    summary: unit.summary,
    description: unit.description,
    fields: unit.fields.map((field) => `${field.name} ${field.meaning}`).join(" "),
    subsystem: unit.subsystem,
  };
}

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new AtomRetrievalError(`向量维度不一致：${a.length} vs ${b.length}`);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  if (!normA || !normB) return 0;
  return dot / Math.sqrt(normA * normB);
}

/**
 * 构建设计索引。
 *
 * 所有设计单元必须有同维度 embedding；缺失直接报错，避免静默降级。
 */
export function buildAtomRetriever(
  designUnits: DesignUnit[],
  options: AtomRetrieverOptions = {},
): AtomRetriever {
  const finalLimit = Math.max(1, Math.min(options.finalLimit ?? atomCandidateLimit(), 20));
  const channelLimit = Math.max(finalLimit, options.channelLimit ?? DEFAULT_CHANNEL_LIMIT);
  const withVectors = designUnits.filter((unit) => unit.embedding?.length);
  if (!designUnits.length) return { rankAtom: () => [] };
  if (withVectors.length !== designUnits.length) {
    const missing = designUnits.filter((unit) => !unit.embedding?.length).map((unit) => unit.code);
    throw new AtomRetrievalError(`设计单元缺少 embedding：${missing.slice(0, 5).join(", ")}`);
  }
  const dimension = withVectors[0].embedding?.length ?? 0;

  const search = new MiniSearch<SearchDocument>({
    idField: "id",
    fields: [...SEARCH_FIELDS],
    tokenize: (text) => tokenize(text),
  });
  search.addAll(designUnits.map(searchDocument));

  function topBm25(queryText: string): string[] {
    return search
      .search(queryText, { boost: SEARCH_BOOST, combineWith: "OR" })
      .slice(0, channelLimit)
      .map((result) => String(result.id));
  }

  function topDense(queryVector: number[]): string[] {
    if (queryVector.length !== dimension) {
      throw new AtomRetrievalError(`原子向量维度 ${queryVector.length} 与设计维度 ${dimension} 不一致`);
    }
    return designUnits
      .map((unit) => ({ id: unit.id, score: cosine(queryVector, unit.embedding ?? []) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, channelLimit)
      .map((item) => item.id);
  }

  const byId = new Map(designUnits.map((unit) => [unit.id, unit]));

  return {
    rankAtom(atom: RequirementAtom, requirementTitle: string): AtomCandidate[] {
      if (!atom.embedding?.length) {
        throw new AtomRetrievalError(`原子 ${atom.id} 缺少 embedding`);
      }
      if (!byId.size) return [];
      const queryText = `${requirementTitle} ${atom.text}`;
      const bm25 = topBm25(queryText);
      const dense = topDense(atom.embedding);
      const merged = new Map<string, AtomCandidate>();

      const add = (id: string, rank: number, channel: "bm25" | "dense") => {
        const design = byId.get(id);
        if (!design) return;
        const current =
          merged.get(id) ?? {
            design,
            rrfScore: 0,
            bm25Rank: null,
            denseRank: null,
          };
        current.rrfScore += 1 / (RRF_K + rank);
        if (channel === "bm25") current.bm25Rank = rank;
        else current.denseRank = rank;
        merged.set(id, current);
      };

      bm25.forEach((id, index) => add(id, index + 1, "bm25"));
      dense.forEach((id, index) => add(id, index + 1, "dense"));
      return [...merged.values()]
        .sort((a, b) => b.rrfScore - a.rrfScore)
        .slice(0, finalLimit);
    },
  };
}
