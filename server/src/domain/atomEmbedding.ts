/**
 * 原子需求 embedding。
 *
 * 只负责调用配置的 embedding 服务并回填向量元数据；不写数据库。
 * 向量必须与 EMBEDDING_DIM 一致，失败直接抛错，不生成假向量。
 */

import type { Requirement, RequirementAtom } from "./types.js";
import { embedTexts, embeddingConfig } from "../evaluation/embeddings.js";
import { nowIso } from "../util/id.js";

export interface AtomEmbeddingOptions {
  model: string;
  dimension: number;
  embed: (texts: string[]) => Promise<number[][] | undefined>;
}

export function configuredEmbeddingDimension(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.EMBEDDING_DIM ?? 1024);
  if (!Number.isInteger(value) || value < 1 || value > 8192) {
    throw new Error("EMBEDDING_DIM 必须是 1–8192 的整数。");
  }
  return value;
}

function needsEmbedding(atom: RequirementAtom, model: string, dimension: number): boolean {
  return (
    !atom.embedding ||
    atom.embedding.length !== dimension ||
    atom.embeddingModel !== model ||
    atom.embeddingDim !== dimension
  );
}

/**
 * 为一个 Requirement 的原子生成 embedding。
 *
 * 相同模型/维度的已有向量会跳过；每批文本由 embed 回调处理。向量维度
 * 不符合配置时抛错，避免把错误维度的向量写进 pgvector。
 */
export async function embedRequirementAtoms(
  requirement: Requirement,
  atoms: RequirementAtom[],
  options: AtomEmbeddingOptions,
): Promise<RequirementAtom[]> {
  if (!atoms.length) return [];
  const pending = atoms.filter((atom) => needsEmbedding(atom, options.model, options.dimension));
  if (!pending.length) return atoms;

  const texts = pending.map((atom) => `${requirement.title} ${atom.text}`.slice(0, 1200));
  const vectors = await options.embed(texts);
  if (!vectors || vectors.length !== pending.length) {
    throw new Error(`Embedding 返回数量不匹配：期望 ${pending.length}，实际 ${vectors?.length ?? 0}`);
  }
  const embeddedAt = nowIso();
  const byId = new Map<string, number[]>();
  for (let index = 0; index < pending.length; index++) {
    const vector = vectors[index];
    if (!Array.isArray(vector) || vector.length !== options.dimension) {
      throw new Error(
        `Embedding 维度不匹配：期望 ${options.dimension}，实际 ${vector?.length ?? 0}`,
      );
    }
    byId.set(pending[index].id, vector);
  }

  return atoms.map((atom) => {
    const embedding = byId.get(atom.id);
    if (!embedding) return atom;
    return {
      ...atom,
      embedding,
      embeddingModel: options.model,
      embeddingDim: embedding.length,
      embeddedAt,
      updatedAt: embeddedAt,
    };
  });
}

/**
 * 从环境读取 embedding 配置并执行。
 *
 * 没有配置 embedding 服务时直接报错，不关闭 Dense、不使用假向量。
 */
export async function embedRequirementAtomsFromConfig(
  requirement: Requirement,
  atoms: RequirementAtom[],
): Promise<RequirementAtom[]> {
  const config = embeddingConfig();
  if (!config) throw new Error("未配置 EMBEDDING_*，无法生成原子需求向量。");
  return embedRequirementAtoms(requirement, atoms, {
    model: config.model,
    dimension: configuredEmbeddingDimension(),
    embed: embedTexts,
  });
}
