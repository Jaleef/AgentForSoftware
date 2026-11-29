/**
 * PostgreSQL 四表 Repository。
 *
 * 直接使用 pg.Pool 读写：
 * - requirement_units
 * - requirement_atoms
 * - design_units
 * - atomic_links
 *
 * 向量以 pgvector 文本格式传入（如 "[0.1,0.2]"），由 SQL 显式 ::vector。
 * atomic_links 是历史快照，不随 requirement/design 删除。
 */

import type { Pool, PoolClient } from "pg";
import type {
  AtomicLink,
  DesignUnit,
  Requirement,
  RequirementAtom,
} from "../domain/types.js";
import type { DesignUnitType, RequirementType, SourceLocation, DbField } from "../types.js";

export function toVector(values: number[] | undefined): string | null {
  if (!values?.length) return null;
  return `[${values.map((value) => Number(value).toFixed(8)).join(",")}]`;
}

export function fromVector(value: unknown): number[] | undefined {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.map(Number);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function jsonValue<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function rowToRequirement(row: Record<string, unknown>): Requirement {
  const atomIds = Array.isArray(row.atom_ids) ? row.atom_ids.map(String) : [];
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    documentId: String(row.document_id),
    code: String(row.code),
    type: String(row.type) as RequirementType,
    subsystem: String(row.subsystem),
    title: String(row.title),
    summary: String(row.summary),
    description: String(row.description),
    detail: String(row.detail),
    testSpec: String(row.test_spec),
    chapter: String(row.chapter),
    chapterPath: jsonValue<string[]>(row.chapter_path, []),
    sourceLocation: jsonValue<SourceLocation>(row.source_location, { page: 0, line: 0 }),
    sourceId: String(row.source_id),
    parentSourceId: String(row.parent_source_id),
    confidence: Number(row.confidence),
    origin: String(row.origin) as Requirement["origin"],
    reviewStatus: String(row.review_status) as Requirement["reviewStatus"],
    reviewNote: String(row.review_note),
    atomIds,
    atomCount: Number(row.atom_count ?? atomIds.length),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function rowToAtom(row: Record<string, unknown>): RequirementAtom {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    requirementId: String(row.requirement_id),
    ordinal: Number(row.ordinal),
    text: String(row.text),
    sourceQuote: String(row.source_quote),
    chapter: String(row.chapter),
    chapterPath: jsonValue<string[]>(row.chapter_path, []),
    sourceLocation: jsonValue<SourceLocation>(row.source_location, { page: 0, line: 0 }),
    sourceId: String(row.source_id),
    ...(row.source_point_id ? { sourcePointId: String(row.source_point_id) } : {}),
    embedding: fromVector(row.embedding),
    ...(row.embedding_model ? { embeddingModel: String(row.embedding_model) } : {}),
    ...(row.embedding_dim ? { embeddingDim: Number(row.embedding_dim) } : {}),
    ...(row.embedded_at ? { embeddedAt: new Date(String(row.embedded_at)).toISOString() } : {}),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function rowToDesign(row: Record<string, unknown>): DesignUnit {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    documentId: String(row.document_id),
    code: String(row.code),
    type: String(row.type) as DesignUnitType,
    subsystem: String(row.subsystem),
    name: String(row.name),
    summary: String(row.summary),
    description: String(row.description),
    detail: String(row.detail),
    sourceQuote: String(row.source_quote),
    interfaceText: String(row.interface_text),
    input: String(row.input),
    output: String(row.output),
    capabilities: jsonValue<string[]>(row.capabilities, []),
    fields: jsonValue<DbField[]>(row.fields, []),
    keywords: jsonValue<string[]>(row.keywords, []),
    chapter: String(row.chapter),
    chapterPath: jsonValue<string[]>(row.chapter_path, []),
    sourceLocation: jsonValue<SourceLocation>(row.source_location, { page: 0, line: 0 }),
    sourceId: String(row.source_id),
    parentSourceId: String(row.parent_source_id),
    confidence: Number(row.confidence),
    origin: String(row.origin) as DesignUnit["origin"],
    reviewStatus: String(row.review_status) as DesignUnit["reviewStatus"],
    reviewNote: String(row.review_note),
    embedding: fromVector(row.embedding),
    ...(row.embedding_model ? { embeddingModel: String(row.embedding_model) } : {}),
    ...(row.embedding_dim ? { embeddingDim: Number(row.embedding_dim) } : {}),
    ...(row.embedded_at ? { embeddedAt: new Date(String(row.embedded_at)).toISOString() } : {}),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function rowToLink(row: Record<string, unknown>): AtomicLink {
  return {
    id: String(row.id),
    campaignId: String(row.campaign_id),
    projectId: String(row.project_id),
    atomId: String(row.atom_id),
    requirementId: String(row.requirement_id),
    designId: String(row.design_id),
    status: String(row.status) as AtomicLink["status"],
    confidence: Number(row.confidence),
    evidence: String(row.evidence),
    method: String(row.method) as AtomicLink["method"],
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

async function inTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    throw error;
  } finally {
    client.release();
  }
}

/** 批量 upsert Requirement。 */
export async function saveRequirements(pool: Pool, requirements: Requirement[]): Promise<void> {
  if (!requirements.length) return;
  await inTransaction(pool, async (client) => {
    for (const requirement of requirements) {
      await client.query(
        `INSERT INTO requirement_units(
          id, project_id, document_id, code, type, subsystem, title, summary,
          description, detail, test_spec, chapter, chapter_path, source_location,
          source_id, parent_source_id, confidence, origin, review_status, review_note,
          created_at, updated_at
        ) VALUES(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22
        )
        ON CONFLICT(id) DO UPDATE SET
          project_id = EXCLUDED.project_id,
          document_id = EXCLUDED.document_id,
          code = EXCLUDED.code,
          type = EXCLUDED.type,
          subsystem = EXCLUDED.subsystem,
          title = EXCLUDED.title,
          summary = EXCLUDED.summary,
          description = EXCLUDED.description,
          detail = EXCLUDED.detail,
          test_spec = EXCLUDED.test_spec,
          chapter = EXCLUDED.chapter,
          chapter_path = EXCLUDED.chapter_path,
          source_location = EXCLUDED.source_location,
          source_id = EXCLUDED.source_id,
          parent_source_id = EXCLUDED.parent_source_id,
          confidence = EXCLUDED.confidence,
          origin = EXCLUDED.origin,
          review_status = EXCLUDED.review_status,
          review_note = EXCLUDED.review_note,
          updated_at = EXCLUDED.updated_at`,
        [
          requirement.id, requirement.projectId, requirement.documentId,
          requirement.code, requirement.type, requirement.subsystem, requirement.title,
          requirement.summary, requirement.description, requirement.detail, requirement.testSpec,
          requirement.chapter, JSON.stringify(requirement.chapterPath),
          JSON.stringify(requirement.sourceLocation), requirement.sourceId,
          requirement.parentSourceId, requirement.confidence, requirement.origin,
          requirement.reviewStatus, requirement.reviewNote, requirement.createdAt,
          requirement.updatedAt,
        ],
      );
    }
  });
}

/** 批量 upsert 原子需求，包含可选向量。 */
export async function saveRequirementAtoms(pool: Pool, atoms: RequirementAtom[]): Promise<void> {
  if (!atoms.length) return;
  await inTransaction(pool, async (client) => {
    for (const atom of atoms) {
      await client.query(
        `INSERT INTO requirement_atoms(
          id, project_id, requirement_id, ordinal, text, source_quote, chapter,
          chapter_path, source_location, source_id, source_point_id,
          embedding, embedding_model, embedding_dim, embedded_at, created_at, updated_at
        ) VALUES(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
          $12::vector,$13,$14,$15,$16,$17
        )
        ON CONFLICT(id) DO UPDATE SET
          requirement_id = EXCLUDED.requirement_id,
          ordinal = EXCLUDED.ordinal,
          text = EXCLUDED.text,
          source_quote = EXCLUDED.source_quote,
          chapter = EXCLUDED.chapter,
          chapter_path = EXCLUDED.chapter_path,
          source_location = EXCLUDED.source_location,
          source_id = EXCLUDED.source_id,
          source_point_id = EXCLUDED.source_point_id,
          embedding = EXCLUDED.embedding,
          embedding_model = EXCLUDED.embedding_model,
          embedding_dim = EXCLUDED.embedding_dim,
          embedded_at = EXCLUDED.embedded_at,
          updated_at = EXCLUDED.updated_at`,
        [
          atom.id, atom.projectId, atom.requirementId, atom.ordinal, atom.text,
          atom.sourceQuote, atom.chapter, JSON.stringify(atom.chapterPath),
          JSON.stringify(atom.sourceLocation), atom.sourceId, atom.sourcePointId ?? null,
          toVector(atom.embedding), atom.embeddingModel ?? null, atom.embeddingDim ?? null,
          atom.embeddedAt ?? null, atom.createdAt, atom.updatedAt,
        ],
      );
    }
  });
}

/** 批量 upsert 设计单元，包含可选向量。 */
export async function saveDesignUnits(pool: Pool, units: DesignUnit[]): Promise<void> {
  if (!units.length) return;
  await inTransaction(pool, async (client) => {
    for (const unit of units) {
      await client.query(
        `INSERT INTO design_units(
          id, project_id, document_id, code, type, subsystem, name, summary,
          description, detail, source_quote, interface_text, input, output,
          capabilities, fields, keywords, chapter, chapter_path, source_location,
          source_id, parent_source_id, confidence, origin, review_status, review_note,
          embedding, embedding_model, embedding_dim, embedded_at, created_at, updated_at
        ) VALUES(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
          $15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,
          $27::vector,$28,$29,$30,$31,$32
        )
        ON CONFLICT(id) DO UPDATE SET
          document_id = EXCLUDED.document_id,
          code = EXCLUDED.code,
          type = EXCLUDED.type,
          subsystem = EXCLUDED.subsystem,
          name = EXCLUDED.name,
          summary = EXCLUDED.summary,
          description = EXCLUDED.description,
          detail = EXCLUDED.detail,
          source_quote = EXCLUDED.source_quote,
          interface_text = EXCLUDED.interface_text,
          input = EXCLUDED.input,
          output = EXCLUDED.output,
          capabilities = EXCLUDED.capabilities,
          fields = EXCLUDED.fields,
          keywords = EXCLUDED.keywords,
          chapter = EXCLUDED.chapter,
          chapter_path = EXCLUDED.chapter_path,
          source_location = EXCLUDED.source_location,
          source_id = EXCLUDED.source_id,
          parent_source_id = EXCLUDED.parent_source_id,
          confidence = EXCLUDED.confidence,
          origin = EXCLUDED.origin,
          review_status = EXCLUDED.review_status,
          review_note = EXCLUDED.review_note,
          embedding = EXCLUDED.embedding,
          embedding_model = EXCLUDED.embedding_model,
          embedding_dim = EXCLUDED.embedding_dim,
          embedded_at = EXCLUDED.embedded_at,
          updated_at = EXCLUDED.updated_at`,
        [
          unit.id, unit.projectId, unit.documentId, unit.code, unit.type, unit.subsystem,
          unit.name, unit.summary, unit.description, unit.detail, unit.sourceQuote,
          unit.interfaceText, unit.input, unit.output, JSON.stringify(unit.capabilities),
          JSON.stringify(unit.fields), JSON.stringify(unit.keywords), unit.chapter,
          JSON.stringify(unit.chapterPath), JSON.stringify(unit.sourceLocation),
          unit.sourceId, unit.parentSourceId, unit.confidence, unit.origin,
          unit.reviewStatus, unit.reviewNote, toVector(unit.embedding),
          unit.embeddingModel ?? null, unit.embeddingDim ?? null, unit.embeddedAt ?? null,
          unit.createdAt, unit.updatedAt,
        ],
      );
    }
  });
}

/**
 * 校验并去重待写入的原子链接。
 *
 * campaignId/projectId 必须一致；同一 atom/design 只保留第一条，避免 LLM
 * 重复输出导致唯一键冲突。
 */
export function normalizeAtomicLinks(
  links: AtomicLink[],
  campaignId: string,
  projectId: string,
): AtomicLink[] {
  const seen = new Set<string>();
  const result: AtomicLink[] = [];
  for (const link of links) {
    if (link.campaignId !== campaignId || link.projectId !== projectId) {
      throw new Error("AtomicLink 的 campaignId/projectId 与当前评价任务不一致。");
    }
    if (!link.atomId || !link.designId || !link.requirementId) {
      throw new Error("AtomicLink 缺少 atomId/designId/requirementId。");
    }
    const pair = `${link.atomId}|${link.designId}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    result.push({
      ...link,
      confidence: Math.max(0, Math.min(1, link.confidence)),
      evidence: String(link.evidence ?? "").slice(0, 500),
    });
  }
  return result;
}

async function insertAtomicLinks(client: PoolClient, links: AtomicLink[]): Promise<void> {
  for (const link of links) {
    await client.query(
      `INSERT INTO atomic_links(
        id, campaign_id, project_id, atom_id, requirement_id, design_id,
        status, confidence, evidence, method, created_at
      ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT(campaign_id, atom_id, design_id) DO UPDATE SET
        status = EXCLUDED.status,
        confidence = EXCLUDED.confidence,
        evidence = EXCLUDED.evidence,
        method = EXCLUDED.method`,
      [
        link.id, link.campaignId, link.projectId, link.atomId, link.requirementId,
        link.designId, link.status, link.confidence, link.evidence, link.method,
        link.createdAt,
      ],
    );
  }
}

/** 批量 upsert 原子-设计链接。 */
export async function saveAtomicLinks(pool: Pool, links: AtomicLink[]): Promise<void> {
  if (!links.length) return;
  await inTransaction(pool, (client) => insertAtomicLinks(client, links));
}

/**
 * 用本次评价结果替换 campaign 的链接。
 *
 * delete + insert 在同一事务中；失败回滚，不留下半套链接。
 */
export async function replaceAtomicLinks(
  pool: Pool,
  campaignId: string,
  projectId: string,
  links: AtomicLink[],
): Promise<AtomicLink[]> {
  const normalized = normalizeAtomicLinks(links, campaignId, projectId);
  await inTransaction(pool, async (client) => {
    await client.query("DELETE FROM atomic_links WHERE campaign_id = $1 AND project_id = $2", [
      campaignId,
      projectId,
    ]);
    await insertAtomicLinks(client, normalized);
  });
  return normalized;
}

export async function listRequirements(pool: Pool, projectId: string): Promise<Requirement[]> {
  const result = await pool.query(
    `SELECT r.*, COALESCE(array_agg(a.id ORDER BY a.ordinal) FILTER (WHERE a.id IS NOT NULL), '{}') AS atom_ids,
            COUNT(a.id)::int AS atom_count
     FROM requirement_units r
     LEFT JOIN requirement_atoms a ON a.requirement_id = r.id
     WHERE r.project_id = $1
     GROUP BY r.id
     ORDER BY r.code`,
    [projectId],
  );
  return result.rows.map((row) => rowToRequirement(row as Record<string, unknown>));
}

/**
 * 替换某文档的需求集合。
 *
 * 调用方传入完整集合（通常包含本次生成 + 手工需求）；先删后写，
 * 避免旧生成结果残留。原子通过外键级联删除。
 */
export async function replaceDocumentRequirements(
  pool: Pool,
  projectId: string,
  documentId: string,
  requirements: Requirement[],
): Promise<void> {
  await pool.query(
    "DELETE FROM requirement_units WHERE project_id = $1 AND document_id = $2",
    [projectId, documentId],
  );
  await saveRequirements(pool, requirements);
}

/** 替换某文档的设计单元集合。 */
export async function replaceDocumentDesignUnits(
  pool: Pool,
  projectId: string,
  documentId: string,
  units: DesignUnit[],
): Promise<void> {
  await pool.query(
    "DELETE FROM design_units WHERE project_id = $1 AND document_id = $2",
    [projectId, documentId],
  );
  await saveDesignUnits(pool, units);
}

export async function getRequirement(
  pool: Pool,
  projectId: string,
  requirementId: string,
): Promise<Requirement | undefined> {
  const result = await pool.query(
    `SELECT r.*, COALESCE(array_agg(a.id ORDER BY a.ordinal) FILTER (WHERE a.id IS NOT NULL), '{}') AS atom_ids,
            COUNT(a.id)::int AS atom_count
     FROM requirement_units r
     LEFT JOIN requirement_atoms a ON a.requirement_id = r.id
     WHERE r.project_id = $1 AND r.id = $2
     GROUP BY r.id`,
    [projectId, requirementId],
  );
  const row = result.rows[0];
  return row ? rowToRequirement(row as Record<string, unknown>) : undefined;
}

export async function getDesignUnit(
  pool: Pool,
  projectId: string,
  designId: string,
): Promise<DesignUnit | undefined> {
  const result = await pool.query(
    "SELECT * FROM design_units WHERE project_id = $1 AND id = $2",
    [projectId, designId],
  );
  const row = result.rows[0];
  return row ? rowToDesign(row as Record<string, unknown>) : undefined;
}

export async function listRequirementAtoms(pool: Pool, projectId: string): Promise<RequirementAtom[]> {
  const result = await pool.query(
    "SELECT * FROM requirement_atoms WHERE project_id = $1 ORDER BY requirement_id, ordinal",
    [projectId],
  );
  return result.rows.map((row) => rowToAtom(row as Record<string, unknown>));
}

export async function listDesignUnits(pool: Pool, projectId: string): Promise<DesignUnit[]> {
  const result = await pool.query(
    "SELECT * FROM design_units WHERE project_id = $1 ORDER BY code",
    [projectId],
  );
  return result.rows.map((row) => rowToDesign(row as Record<string, unknown>));
}

/**
 * 使用 pgvector 做设计单元余弦召回。
 *
 * `<=>` 返回 cosine distance，按升序取最近邻。只返回已写入向量的设计，
 * 不做内存余弦回退。
 */
export async function searchDesignIdsByVector(
  pool: Pool,
  projectId: string,
  embedding: number[],
  limit: number,
): Promise<string[]> {
  const vector = toVector(embedding);
  if (!vector) throw new Error("查询向量不能为空。");
  const result = await pool.query<{ id: string }>(
    `SELECT id
     FROM design_units
     WHERE project_id = $1 AND embedding IS NOT NULL
     ORDER BY embedding <=> $2::vector
     LIMIT $3`,
    [projectId, vector, Math.max(1, Math.min(limit, 100))],
  );
  return result.rows.map((row) => row.id);
}

export async function listAtomicLinks(pool: Pool, campaignId: string): Promise<AtomicLink[]> {
  const result = await pool.query(
    "SELECT * FROM atomic_links WHERE campaign_id = $1 ORDER BY created_at, id",
    [campaignId],
  );
  return result.rows.map((row) => rowToLink(row as Record<string, unknown>));
}

/** 删除需求；atoms 级联删除，历史 atomic_links 保留。 */
export async function deleteRequirement(pool: Pool, projectId: string, requirementId: string): Promise<boolean> {
  const result = await pool.query(
    "DELETE FROM requirement_units WHERE project_id = $1 AND id = $2",
    [projectId, requirementId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 删除设计单元；历史 atomic_links 保留。 */
export async function deleteDesignUnit(pool: Pool, projectId: string, designId: string): Promise<boolean> {
  const result = await pool.query(
    "DELETE FROM design_units WHERE project_id = $1 AND id = $2",
    [projectId, designId],
  );
  return (result.rowCount ?? 0) > 0;
}
