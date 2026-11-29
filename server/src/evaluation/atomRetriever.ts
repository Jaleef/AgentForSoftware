/**
 * 原子级混合检索。
 *
 * 每个 RequirementAtom 独立执行：
 * - BM25（MiniSearch）
 * - Dense（余弦）
 * - RRF 融合
 * - 取 Top N（默认 4）
 *
 * Dense 通过注入的 pgvector 查询完成；BM25 与 RRF 保持纯进程内逻辑。
 */

import MiniSearch from "minisearch";
import type { Pool } from "pg";
import type { DesignUnit, RequirementAtom } from "../domain/types.js";
import { searchDesignIdsByVector } from "../storage/contentRepository.js";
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

export type DenseSearch = (
  atom: RequirementAtom,
  limit: number,
) => Promise<string[]>;

export interface AtomRetriever {
  rankAtom(atom: RequirementAtom, requirementTitle: string): Promise<AtomCandidate[]>;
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

/**
 * 构建设计索引。
 *
 * 所有设计单元必须有 embedding；缺失直接报错。Dense 查询由 denseSearch
 * 注入，生产环境使用 pgvector，测试可注入假查询。
 */
export function buildAtomRetriever(
  designUnits: DesignUnit[],
  options: AtomRetrieverOptions,
  denseSearch: DenseSearch,
): AtomRetriever {
  const finalLimit = Math.max(1, Math.min(options.finalLimit ?? atomCandidateLimit(), 20));
  const channelLimit = Math.max(finalLimit, options.channelLimit ?? DEFAULT_CHANNEL_LIMIT);
  const withVectors = designUnits.filter((unit) => unit.embedding?.length);
  if (!designUnits.length) return { rankAtom: async () => [] };
  if (withVectors.length !== designUnits.length) {
    const missing = designUnits.filter((unit) => !unit.embedding?.length).map((unit) => unit.code);
    throw new AtomRetrievalError(`设计单元缺少 embedding：${missing.slice(0, 5).join(", ")}`);
  }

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

  const byId = new Map(designUnits.map((unit) => [unit.id, unit]));

  return {
    async rankAtom(atom: RequirementAtom, requirementTitle: string): Promise<AtomCandidate[]> {
      if (!atom.embedding?.length) {
        throw new AtomRetrievalError(`原子 ${atom.id} 缺少 embedding`);
      }
      if (!byId.size) return [];
      const queryText = `${requirementTitle} ${atom.text}`;
      const bm25 = topBm25(queryText);
      const dense = await denseSearch(atom, channelLimit);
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

/** 生产入口：Dense 走 pgvector，BM25 走进程内 MiniSearch。 */
export function buildPostgresAtomRetriever(
  pool: Pool,
  projectId: string,
  designUnits: DesignUnit[],
  options: AtomRetrieverOptions = {},
): AtomRetriever {
  return buildAtomRetriever(designUnits, options, async (atom, limit) => {
    if (!atom.embedding?.length) throw new AtomRetrievalError(`原子 ${atom.id} 缺少 embedding`);
    return searchDesignIdsByVector(pool, projectId, atom.embedding, limit);
  });
}
