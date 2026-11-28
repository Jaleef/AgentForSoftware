/**
 * PostgreSQL 持久化与设置存储。
 *
 * 对外保留 StoreData 和 getStore()/mutateStore() 接口；内部使用 pg.Pool，
 * 顶层实体仍以 payload JSONB 存储。需求/原子/设计/链接四张表在后续
 * repository 步骤接管，当前先完成基础业务表切换。
 */

import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool, PoolClient } from "pg";
import type {
  AppSettings,
  Campaign,
  CodeSnapshot,
  LlmSettings,
  Project,
  StoredDocument,
  StoreData,
} from "./types.js";
import { nowIso } from "./util/id.js";
import { applyEnvOverrides } from "./config/env.js";
import { closePostgres, getPostgresPool } from "./storage/postgres.js";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, "..");
export const dataDir = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : resolve(packageRoot, "..", "data");
export const uploadsDir = join(dataDir, "uploads");

const emptyStore: StoreData = {
  version: 1,
  projects: [],
  documents: [],
  snapshots: [],
  campaigns: [],
};

interface PersistedRows {
  projects: Map<string, string>;
  documents: Map<string, string>;
  snapshots: Map<string, string>;
  campaigns: Map<string, string>;
}

let cache: StoreData | null = null;
let persisted: PersistedRows = emptyRows();
let loading: Promise<StoreData> | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();

function emptyRows(): PersistedRows {
  return {
    projects: new Map(),
    documents: new Map(),
    snapshots: new Map(),
    campaigns: new Map(),
  };
}

function ensureDirs(): void {
  for (const dir of [dataDir, uploadsDir]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
}

function pool(): Pool {
  ensureDirs();
  return getPostgresPool();
}

async function readPayloads<T>(client: PoolClient, table: string): Promise<T[]> {
  const result = await client.query<{ payload: T }>(`SELECT payload FROM ${table} ORDER BY id`);
  return result.rows.map((row) => row.payload);
}

async function loadFromDb(): Promise<StoreData> {
  const client = await pool().connect();
  try {
    const [projects, documents, snapshots, campaigns] = await Promise.all([
      readPayloads<Project>(client, "projects"),
      readPayloads<StoredDocument>(client, "documents"),
      readPayloads<CodeSnapshot>(client, "snapshots"),
      readPayloads<Campaign>(client, "campaigns"),
    ]);
    return { version: 1, projects, documents, snapshots, campaigns };
  } finally {
    client.release();
  }
}

function rowsFrom(data: StoreData): PersistedRows {
  return {
    projects: new Map(data.projects.map((item) => [item.id, JSON.stringify(item)])),
    documents: new Map(data.documents.map((item) => [item.id, JSON.stringify(item)])),
    snapshots: new Map(data.snapshots.map((item) => [item.id, JSON.stringify(item)])),
    campaigns: new Map(data.campaigns.map((item) => [item.id, JSON.stringify(item)])),
  };
}

async function upsert(
  client: PoolClient,
  table: string,
  columns: string[],
  values: unknown[],
): Promise<void> {
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
  const updates = columns
    .filter((column) => column !== "id")
    .map((column) => `${column} = EXCLUDED.${column}`)
    .join(", ");
  await client.query(
    `INSERT INTO ${table}(${columns.join(", ")}) VALUES(${placeholders})
     ON CONFLICT(id) DO UPDATE SET ${updates}`,
    values,
  );
}

async function deleteMissing(
  client: PoolClient,
  table: string,
  current: Map<string, string>,
  previous: Map<string, string>,
): Promise<void> {
  for (const id of previous.keys()) {
    if (!current.has(id)) await client.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  }
}

async function persist(data: StoreData): Promise<void> {
  const next = rowsFrom(data);
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    for (const project of data.projects) {
      if (persisted.projects.get(project.id) === next.projects.get(project.id)) continue;
      await upsert(
        client,
        "projects",
        ["id", "created_at", "updated_at", "payload"],
        [project.id, project.createdAt, project.updatedAt, next.projects.get(project.id)],
      );
    }
    for (const document of data.documents) {
      if (persisted.documents.get(document.id) === next.documents.get(document.id)) continue;
      await upsert(
        client,
        "documents",
        ["id", "project_id", "kind", "uploaded_at", "updated_at", "payload"],
        [
          document.id,
          document.projectId,
          document.kind,
          document.uploadedAt,
          document.updatedAt,
          next.documents.get(document.id),
        ],
      );
    }
    for (const snapshot of data.snapshots) {
      if (persisted.snapshots.get(snapshot.id) === next.snapshots.get(snapshot.id)) continue;
      await upsert(
        client,
        "snapshots",
        ["id", "project_id", "created_at", "payload"],
        [snapshot.id, snapshot.projectId, snapshot.createdAt, next.snapshots.get(snapshot.id)],
      );
    }
    for (const campaign of data.campaigns) {
      if (persisted.campaigns.get(campaign.id) === next.campaigns.get(campaign.id)) continue;
      await upsert(
        client,
        "campaigns",
        ["id", "project_id", "status", "created_at", "updated_at", "payload"],
        [
          campaign.id,
          campaign.projectId,
          campaign.status,
          campaign.createdAt,
          campaign.finishedAt ?? campaign.startedAt ?? campaign.createdAt,
          next.campaigns.get(campaign.id),
        ],
      );
    }

    await deleteMissing(client, "documents", next.documents, persisted.documents);
    await deleteMissing(client, "snapshots", next.snapshots, persisted.snapshots);
    await deleteMissing(client, "campaigns", next.campaigns, persisted.campaigns);
    await deleteMissing(client, "projects", next.projects, persisted.projects);
    await client.query("COMMIT");
    persisted = next;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* preserve original error */
    }
    cache = null;
    throw error;
  } finally {
    client.release();
  }
}

export async function getStore(): Promise<StoreData> {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => {
      const data = await loadFromDb();
      cache = data;
      persisted = rowsFrom(data);
      return data;
    })().finally(() => {
      loading = null;
    });
  }
  return loading;
}

/**
 * 串行修改并持久化全局数据仓库。
 *
 * 先在内存副本上执行修改，再在一个 PostgreSQL 事务中写入；失败时清空
 * 缓存，确保下一次从数据库重新加载。
 */
export function mutateStore<T>(fn: (data: StoreData) => T | Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const data = await getStore();
    try {
      const result = await fn(data);
      await persist(data);
      return result;
    } catch (error) {
      cache = null;
      throw error;
    }
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => undefined);
  return next;
}

export async function findProject(projectId: string): Promise<Project | undefined> {
  const data = await getStore();
  return data.projects.find((p) => p.id === projectId);
}

export async function getProjectDocuments(projectId: string): Promise<StoredDocument[]> {
  const data = await getStore();
  return data.documents.filter((d) => d.projectId === projectId);
}

export async function getDocument(projectId: string, kind: "srs" | "sdd"): Promise<StoredDocument | undefined> {
  const docs = await getProjectDocuments(projectId);
  return docs.filter((d) => d.kind === kind).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0];
}

export async function getSnapshot(projectId: string): Promise<CodeSnapshot | undefined> {
  const data = await getStore();
  return data.snapshots
    .filter((s) => s.projectId === projectId && s.status === "ready")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export async function getCampaigns(projectId: string): Promise<Campaign[]> {
  const data = await getStore();
  return data.campaigns
    .filter((c) => c.projectId === projectId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getCampaign(projectId: string, campaignId: string): Promise<Campaign | undefined> {
  const data = await getStore();
  return data.campaigns.find((c) => c.projectId === projectId && c.id === campaignId);
}

export function projectDir(projectId: string): string {
  return join(uploadsDir, projectId);
}

export function ensureProjectDir(projectId: string): string {
  const dir = projectDir(projectId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function touchProject(project: Project): void {
  project.updatedAt = nowIso();
}

const defaultLlm: LlmSettings = {
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  model: "deepseek-chat",
  temperature: 0.1,
  maxTokens: 4096,
  concurrency: 3,
  timeoutMs: 120000,
  jsonMode: true,
  mock: false,
};

const defaultSettings: AppSettings = { llm: defaultLlm };

/** Settings as stored in PostgreSQL, without development .env overrides. */
export async function readStoredSettings(): Promise<AppSettings> {
  const result = await pool().query<{ payload: Partial<AppSettings> }>(
    "SELECT payload FROM settings WHERE id = 1",
  );
  const payload = result.rows[0]?.payload;
  if (!payload) return structuredClone(defaultSettings);
  return { llm: { ...defaultLlm, ...(payload.llm ?? {}) } };
}

/** Effective settings: stored values, overlaid by development .env when active. */
export async function readSettings(): Promise<AppSettings> {
  const stored = await readStoredSettings();
  return { llm: applyEnvOverrides(stored.llm) };
}

export async function writeSettings(settings: AppSettings): Promise<void> {
  await pool().query(
    `INSERT INTO settings(id, payload, updated_at) VALUES(1, $1, $2)
     ON CONFLICT(id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
    [JSON.stringify(settings), nowIso()],
  );
}

export async function publicSettings(): Promise<
  Omit<LlmSettings, "apiKey"> & { hasApiKey: boolean; apiKeyHint: string }
> {
  const { apiKey, ...rest } = (await readSettings()).llm;
  return {
    ...rest,
    hasApiKey: Boolean(apiKey),
    apiKeyHint: apiKey ? `${apiKey.slice(0, 3)}••••${apiKey.slice(-4)}` : "",
  };
}

export async function isLlmConfigured(): Promise<boolean> {
  const llm = (await readSettings()).llm;
  return Boolean(llm.baseUrl && llm.model && (llm.apiKey || llm.mock));
}

/** Read a cached requirement→design LLM batch result. */
export async function readCoverageCache(cacheKey: string): Promise<string | undefined> {
  const result = await pool().query<{ payload: unknown }>(
    "SELECT payload FROM judgement_cache WHERE cache_key = $1",
    [cacheKey],
  );
  const payload = result.rows[0]?.payload;
  if (payload === undefined) return undefined;
  await pool().query("UPDATE judgement_cache SET last_used_at = $1 WHERE cache_key = $2", [
    nowIso(),
    cacheKey,
  ]);
  return typeof payload === "string" ? payload : JSON.stringify(payload);
}

/** Store a successful requirement→design LLM batch result. */
export async function writeCoverageCache(
  cacheKey: string,
  payload: string,
  model: string,
  promptVersion: string,
): Promise<void> {
  const now = nowIso();
  await pool().query(
    `INSERT INTO judgement_cache(cache_key, model, prompt_version, payload, created_at, last_used_at)
     VALUES($1, $2, $3, $4, $5, $6)
     ON CONFLICT(cache_key) DO UPDATE SET
       payload = EXCLUDED.payload,
       model = EXCLUDED.model,
       prompt_version = EXCLUDED.prompt_version,
       last_used_at = EXCLUDED.last_used_at`,
    [cacheKey, model, promptVersion, payload, now, now],
  );
}

/** Remove all cached evaluation batches. */
export async function clearCoverageCache(): Promise<number> {
  const result = await pool().query("DELETE FROM judgement_cache");
  return result.rowCount ?? 0;
}

/** Close the pool; used by tests and graceful shutdown. */
export async function closeStore(): Promise<void> {
  cache = null;
  persisted = emptyRows();
  await closePostgres();
}
