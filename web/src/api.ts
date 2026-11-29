/**
 * 前端 API 客户端与展示格式化。
 *
 * 封装所有后端请求，并提供日期、字节和百分比格式化。
 */

import type {
  Campaign,
  CodeFile,
  Coverage,
  DesignUnit,
  DocumentKind,
  DocumentMeta,
  DocumentSummary,
  LlmSettings,
  ProjectSummary,
  Relation,
  Requirement,
  RequirementAtom,
  RequirementType,
  SettingsResponse,
  SnapshotMeta,
} from "./types";

/**
 * 发送前端 API 请求并统一处理错误。
 *
 * 自动设置 JSON Content-Type，解析后端错误消息。
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  let payload: unknown = undefined;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = { error: text };
  }
  if (!response.ok) {
    const message = (payload as { error?: string } | undefined)?.error ?? `请求失败（HTTP ${response.status}）`;
    throw new Error(message);
  }
  return payload as T;
}

/** 临时前端适配：新 Coverage → 旧评价页 Relation 展示结构。 */
function coverageToRelation(coverage: Coverage): Relation {
  return {
    id: coverage.id,
    level: coverage.level,
    sourceCode: coverage.sourceCode,
    sourceName: coverage.sourceName,
    sourceType: coverage.sourceType,
    sourceSubsystem: coverage.sourceSubsystem,
    targetCodes: coverage.targetCodes,
    targetNames: coverage.targetNames,
    status: coverage.status,
    confidence: coverage.confidence,
    severity: coverage.severity,
    rationale: coverage.rationale,
    evidence: coverage.evidence,
    gaps: coverage.gaps,
    suggestions: coverage.suggestions,
    method: coverage.method,
    reviewStatus: coverage.reviewStatus,
    reviewNote: coverage.reviewNote,
    coverageRatio: coverage.coverageRatio,
    targetCoverages: coverage.designContributions.map((item) => ({
      targetCode: item.designCode,
      targetName: item.designName,
      coveredObligationIds: item.coveredAtomIds,
      partialObligationIds: item.partialAtomIds,
      conflictingObligationIds: item.conflictingAtomIds,
      contributionRatio: item.contributionRatio,
      evidence: item.evidence,
      confidence: item.confidence,
    })),
    obligations: coverage.atomCoverages.map((item) => ({
      id: item.atomId,
      text: item.text,
      status: item.status,
      coveredBy: item.coveredBy,
    })),
  };
}

function normalizeCampaign(campaign: Campaign): Campaign {
  if (!campaign.relations?.length && campaign.coverages?.length) {
    return { ...campaign, relations: campaign.coverages.map(coverageToRelation) };
  }
  return campaign;
}

/**
 * 前端后端 API 方法集合。
 *
 * 按项目、文档、单元、评价、报告和设置分组封装请求。
 */
export const api = {
  listProjects: () =>
    request<{ projects: ProjectSummary[] }>("/projects").then((response) => response.projects),
  getProject: (projectId: string) => request<{ project: ProjectSummary }>(`/projects/${projectId}`).then((r) => r.project),
  createProject: (name: string, description: string) =>
    request<{ project: { id: string } }>("/projects", {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }).then((r) => r.project),
  deleteProject: (projectId: string) => request<{ ok: boolean }>(`/projects/${projectId}`, { method: "DELETE" }),

  listDocuments: (projectId: string) =>
    request<{ documents: DocumentSummary[] }>(`/projects/${projectId}/documents`).then((r) => r.documents),
  getDocument: (projectId: string, kind: DocumentKind) =>
    request<{ document: DocumentMeta; requirementCount?: number; atomCount?: number; designUnitCount?: number }>(
      `/projects/${projectId}/documents/${kind}`,
    ).then((r) => r.document),
  uploadDocument: (projectId: string, kind: DocumentKind, file: File, useLlm: boolean) => {
    const form = new FormData();
    form.append("file", file);
    form.append("kind", kind);
    form.append("useLlm", String(useLlm));
    return request<{ document: DocumentSummary }>(`/projects/${projectId}/documents`, {
      method: "POST",
      body: form,
    }).then((r) => r.document);
  },
  deleteDocument: (projectId: string, docId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/documents/${docId}`, { method: "DELETE" }),
  reparseDocument: (projectId: string, docId: string) =>
    request<{ document: DocumentSummary }>(`/projects/${projectId}/documents/${docId}/reparse`, {
      method: "POST",
    }).then((r) => r.document),
  enrichDocument: (projectId: string, docId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/documents/${docId}/enrich`, { method: "POST" }),
  listRequirements: (projectId: string) =>
    request<{ requirements: Requirement[]; atoms: RequirementAtom[] }>(
      `/projects/${projectId}/requirements`,
    ),
  getRequirement: (projectId: string, requirementId: string) =>
    request<{ requirement: Requirement; atoms: RequirementAtom[] }>(
      `/projects/${projectId}/requirements/${requirementId}`,
    ),
  createRequirement: (
    projectId: string,
    input: {
      type?: RequirementType;
      title?: string;
      description: string;
      detail?: string;
      subsystem?: string;
      testSpec?: string;
      atoms: Array<{ text: string; sourceQuote?: string }>;
      sourceId?: string;
    },
  ) =>
    request<{ requirement: Requirement; atoms: RequirementAtom[] }>(`/projects/${projectId}/requirements`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteRequirement: (projectId: string, requirementId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/requirements/${requirementId}`, {
      method: "DELETE",
    }),
  patchRequirement: (
    projectId: string,
    requirementId: string,
    patch: { type?: RequirementType; reviewNote?: string; reviewStatus?: "pending" | "confirmed" },
  ) =>
    request<{ requirement: Requirement }>(`/projects/${projectId}/requirements/${requirementId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  listDesignUnits: (projectId: string) =>
    request<{ designUnits: DesignUnit[] }>(`/projects/${projectId}/design-units`).then((r) => r.designUnits),
  getDesignUnit: (projectId: string, designId: string) =>
    request<{ designUnit: DesignUnit }>(`/projects/${projectId}/design-units/${designId}`).then(
      (r) => r.designUnit,
    ),
  createDesignUnit: (
    projectId: string,
    input: {
      type?: DesignUnit["type"];
      name: string;
      description?: string;
      detail?: string;
      subsystem?: string;
      interfaceText?: string;
      input?: string;
      output?: string;
      capabilities?: string[];
      sourceId?: string;
    },
  ) =>
    request<{ designUnit: DesignUnit }>(`/projects/${projectId}/design-units`, {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.designUnit),
  deleteDesignUnit: (projectId: string, designId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/design-units/${designId}`, {
      method: "DELETE",
    }),
  patchDesignUnit: (
    projectId: string,
    designId: string,
    patch: { reviewNote?: string; reviewStatus?: "pending" | "confirmed"; capabilities?: string[] },
  ) =>
    request<{ designUnit: DesignUnit }>(`/projects/${projectId}/design-units/${designId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  listSnapshots: (projectId: string) =>
    request<{ snapshots: SnapshotMeta[] }>(`/projects/${projectId}/snapshots`).then((r) => r.snapshots),
  latestSnapshot: (projectId: string) =>
    request<{ snapshot: SnapshotMeta }>(`/projects/${projectId}/snapshots/latest`).then((r) => r.snapshot),
  registerSnapshot: (projectId: string, rootPath: string, commit: string) =>
    request<{ snapshot: SnapshotMeta }>(`/projects/${projectId}/snapshots`, {
      method: "POST",
      body: JSON.stringify({ rootPath, commit }),
    }).then((r) => r.snapshot),
  getSnapshotFile: (projectId: string, snapshotId: string, path: string) =>
    request<{ file: CodeFile }>(
      `/projects/${projectId}/snapshots/${snapshotId}/file?path=${encodeURIComponent(path)}`,
    ).then((r) => r.file),
  deleteSnapshot: (projectId: string, snapshotId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/snapshots/${snapshotId}`, { method: "DELETE" }),

  listCampaigns: (projectId: string) =>
    request<{ campaigns: Campaign[] }>(`/projects/${projectId}/campaigns`).then((r) => r.campaigns),
  getCampaign: (projectId: string, campaignId: string) =>
    request<{ campaign: Campaign }>(`/projects/${projectId}/campaigns/${campaignId}`).then((r) =>
      normalizeCampaign(r.campaign),
    ),
  getCampaignStatus: (projectId: string, campaignId: string) =>
    request<{ campaign: Campaign }>(
      `/projects/${projectId}/campaigns/${campaignId}?statusOnly=1`,
    ).then((r) => normalizeCampaign(r.campaign)),
  createCampaign: (
    projectId: string,
    payload: {
      name?: string;
      levels: Array<"requirement_design" | "design_code">;
      subsystems: string[];
      profile?: "economy" | "balanced" | "quality";
    },
  ) =>
    request<{ campaign: Campaign }>(`/projects/${projectId}/campaigns`, {
      method: "POST",
      body: JSON.stringify(payload),
    }).then((r) => r.campaign),
  cancelCampaign: (projectId: string, campaignId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/campaigns/${campaignId}/cancel`, { method: "POST" }),
  reviewRelation: (
    projectId: string,
    campaignId: string,
    relationId: string,
    reviewStatus: "pending" | "accepted" | "rejected",
    reviewNote = "",
  ) =>
    request<{ coverage: Coverage }>(
      `/projects/${projectId}/campaigns/${campaignId}/coverages/${relationId}`,
      { method: "PATCH", body: JSON.stringify({ reviewStatus, reviewNote }) },
    ),
  exportReportUrl: (projectId: string, campaignId: string, format: "md" | "csv" | "json") =>
    `/api/projects/${projectId}/campaigns/${campaignId}/export?format=${format}`,

  getSettings: () => request<SettingsResponse>("/settings"),
  saveSettings: (llm: Partial<LlmSettings>, clearApiKey = false) =>
    request<SettingsResponse>("/settings", {
      method: "PUT",
      body: JSON.stringify({ llm, clearApiKey }),
    }),
  testSettings: (llm: Partial<LlmSettings>) =>
    request<{
      ok: boolean;
      latencyMs: number;
      message: string;
      source?: "env" | "settings";
      apiKeyHint?: string;
    }>("/settings/test", {
      method: "POST",
      body: JSON.stringify({ llm }),
    }),
};

export function formatDate(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

export function formatShortDate(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function percent(value: number): string {
  return `${value.toFixed(1)}%`;
}
