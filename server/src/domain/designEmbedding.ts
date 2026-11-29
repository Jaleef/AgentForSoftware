/**
 * 设计单元 embedding。
 *
 * 设计单元文本不是简单取 description，而是组合评价和召回真正需要的字段：
 * 名称、摘要、接口、输入输出、capabilities、fields、keywords。
 *
 * 只负责生成和回填，不写数据库。
 */

import type { DesignUnit } from "./types.js";
import { embedTexts, embeddingConfig } from "../evaluation/embeddings.js";
import { configuredEmbeddingDimension } from "./atomEmbedding.js";
import { nowIso } from "../util/id.js";

export interface DesignEmbeddingOptions {
  model: string;
  dimension: number;
  embed: (texts: string[]) => Promise<number[][] | undefined>;
}

/** 组合设计单元的 embedding 文本。 */
export function designTextForEmbedding(unit: DesignUnit): string {
  return [
    unit.name,
    unit.summary,
    unit.description,
    unit.interfaceText,
    unit.input,
    unit.output,
    ...unit.capabilities,
    ...unit.keywords,
    ...unit.fields.map((field) => `${field.name} ${field.meaning}`),
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 2400);
}

function needsEmbedding(unit: DesignUnit, model: string, dimension: number): boolean {
  return (
    !unit.embedding ||
    unit.embedding.length !== dimension ||
    unit.embeddingModel !== model ||
    unit.embeddingDim !== dimension
  );
}

/**
 * 批量生成设计单元 embedding。
 *
 * 同模型、同维度的已有向量跳过；返回新的 DesignUnit 数组，不修改入参。
 */
export async function embedDesignUnits(
  units: DesignUnit[],
  options: DesignEmbeddingOptions,
): Promise<DesignUnit[]> {
  if (!units.length) return [];
  const pending = units.filter((unit) => needsEmbedding(unit, options.model, options.dimension));
  if (!pending.length) return units;

  const vectors = await options.embed(pending.map(designTextForEmbedding));
  if (!vectors || vectors.length !== pending.length) {
    throw new Error(`Design embedding 返回数量不匹配：期望 ${pending.length}，实际 ${vectors?.length ?? 0}`);
  }
  const embeddedAt = nowIso();
  const byId = new Map<string, number[]>();
  for (let index = 0; index < pending.length; index++) {
    const vector = vectors[index];
    if (!Array.isArray(vector) || vector.length !== options.dimension) {
      throw new Error(
        `Design embedding 维度不匹配：期望 ${options.dimension}，实际 ${vector?.length ?? 0}`,
      );
    }
    byId.set(pending[index].id, vector);
  }

  return units.map((unit) => {
    const embedding = byId.get(unit.id);
    if (!embedding) return unit;
    return {
      ...unit,
      embedding,
      embeddingModel: options.model,
      embeddingDim: embedding.length,
      embeddedAt,
      updatedAt: embeddedAt,
    };
  });
}

/** 从环境读取 embedding 配置并生成设计向量。 */
export async function embedDesignUnitsFromConfig(units: DesignUnit[]): Promise<DesignUnit[]> {
  const config = embeddingConfig();
  if (!config) throw new Error("未配置 EMBEDDING_*，无法生成设计单元向量。");
  return embedDesignUnits(units, {
    model: config.model,
    dimension: configuredEmbeddingDimension(),
    embed: embedTexts,
  });
}
