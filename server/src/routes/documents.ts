/**
 * 文档、需求单元、设计单元 API。
 *
 * 上传/重解析/LLM 整理文档，以及需求和设计单元的人工新增、删除、审核。
 */

import { Router } from "express";
import multer from "multer";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { DocumentKind } from "../types.js";
import {
  decodeFilename,
  documentSummary,
  reparseDocument,
  recomputeRequirementStats,
  runEnrichment,
  saveParsedDocument,
} from "../services/documents.js";
import { getStore, mutateStore, projectDir, readSettings } from "../store.js";
import {
  listDesignUnits,
  listRequirementAtoms,
  listRequirements,
} from "../storage/contentRepository.js";
import { getPostgresPool } from "../storage/postgres.js";

export const documentsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 80 * 1024 * 1024, files: 1 },
});

function requireDocStore(docId: string) {
  return getStore().then((data) => data.documents.find((d) => d.id === docId));
}

/**
 * 上传并解析 DOCX 文档。
 *
 * 保存原文件，解析需求/设计点，必要时启动 LLM 整理。
 *
 * 前端入口：项目详情页「上传 DOCX」按钮或拖拽上传（ProjectDetailPage.tsx:84）
 */
documentsRouter.post("/projects/:projectId/documents", upload.single("file"), async (req, res) => {
  const projectId = req.params.projectId;
  const data = await getStore();
  const project = data.projects.find((p) => p.id === projectId);
  if (!project) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "请选择要上传的 DOCX 文档" });
    return;
  }
  const kind = String(req.body?.kind ?? "") as DocumentKind;
  if (kind !== "srs" && kind !== "sdd") {
    res.status(400).json({ error: "kind 必须为 srs 或 sdd" });
    return;
  }
  const originalName = decodeFilename(file.originalname);
  if (!/\.docx$/i.test(originalName)) {
    res.status(400).json({ error: "当前版本支持 DOCX 文档，请先将 PDF/其他格式另存为 .docx 后上传。" });
    return;
  }
  const useLlm = String(req.body?.useLlm ?? "true") === "true";
  try {
    const doc = await saveParsedDocument({
      projectId,
      kind,
      originalName,
      buffer: file.buffer,
      useLlm,
    });
    res.status(201).json({ document: documentSummary(doc) });
  } catch (err) {
    res.status(400).json({ error: `文档解析失败：${(err as Error).message}` });
  }
});

// 前端入口：项目详情页加载需求/设计文档卡片（ProjectDetailPage.tsx:42）
documentsRouter.get("/projects/:projectId/documents", async (req, res) => {
  const data = await getStore();
  const project = data.projects.find((p) => p.id === req.params.projectId);
  if (!project) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  res.json({
    documents: data.documents
      .filter((d) => d.projectId === project.id)
      .map((d) => documentSummary(d)),
  });
});

// 前端入口：需求结构页/设计结构页/评价页加载文档内容（RequirementsPage.tsx:53、DesignPage.tsx:64、EvaluationPage.tsx:37）
documentsRouter.get("/projects/:projectId/documents/:kind", async (req, res) => {
  const kind = req.params.kind as DocumentKind;
  if (kind !== "srs" && kind !== "sdd") {
    res.status(400).json({ error: "kind 必须为 srs 或 sdd" });
    return;
  }
  const data = await getStore();
  const project = data.projects.find((p) => p.id === req.params.projectId);
  if (!project) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  const doc = data.documents
    .filter((d) => d.projectId === project.id && d.kind === kind)
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0];
  if (!doc) {
    res.status(404).json({ error: kind === "srs" ? "尚未上传需求文档" : "尚未上传设计文档" });
    return;
  }
  const document = {
    id: doc.id,
    projectId: doc.projectId,
    kind: doc.kind,
    filename: doc.filename,
    originalName: doc.originalName,
    size: doc.size,
    sha256: doc.sha256,
    version: doc.version,
    uploadedAt: doc.uploadedAt,
    updatedAt: doc.updatedAt,
    status: doc.status,
    useLlm: doc.useLlm,
    error: doc.error,
    pageCount: doc.pageCount,
    stats: doc.stats,
    warnings: doc.warnings,
  };
  if (kind === "srs") {
    const [requirements, atoms] = await Promise.all([
      listRequirements(getPostgresPool(), project.id),
      listRequirementAtoms(getPostgresPool(), project.id),
    ]);
    res.json({ document, requirementCount: requirements.length, atomCount: atoms.length });
    return;
  }
  const designUnits = await listDesignUnits(getPostgresPool(), project.id);
  res.json({ document, designUnitCount: designUnits.length });
});

// 前端入口：项目详情页「撤销导入」按钮（ProjectDetailPage.tsx:97）
documentsRouter.delete("/projects/:projectId/documents/:docId", async (req, res) => {
  const projectId = req.params.projectId;
  const docId = req.params.docId;
  const removed = await mutateStore((data) => {
    const doc = data.documents.find((d) => d.id === docId && d.projectId === projectId);
    if (!doc) return undefined;
    data.documents = data.documents.filter((d) => d.id !== docId);
    return doc;
  });
  if (!removed) {
    res.status(404).json({ error: "文档不存在" });
    return;
  }
  try {
    const path = join(projectDir(projectId), removed.filename);
    if (existsSync(path)) unlinkSync(path);
  } catch {
    /* ignore */
  }
  res.json({ ok: true });
});

/**
 * 重新拆分文档。
 *
 * 重新抽取需求/设计点，保留人工单元并刷新统计。
 *
 * 前端入口：项目详情页「重新拆分」按钮（ProjectDetailPage.tsx:110）
 */
documentsRouter.post("/projects/:projectId/documents/:docId/reparse", async (req, res) => {
  const doc = await requireDocStore(req.params.docId);
  if (!doc || doc.projectId !== req.params.projectId) {
    res.status(404).json({ error: "文档不存在" });
    return;
  }
  try {
    const updated = await reparseDocument(doc.id);
    if (!updated) {
      res.status(404).json({ error: "文档不存在" });
      return;
    }
    // Reparse is intentionally deterministic: it only refreshes rule parsing.
    // LLM enrichment is a separate explicit action so a bad key cannot make
    // every reparse look like a parsing failure.
    res.json({ document: documentSummary(updated) });
  } catch (err) {
    res.status(400).json({ error: `重新拆分失败：${(err as Error).message}` });
  }
});

/**
 * 启动文档 LLM 整理。
 *
 * 对需求/设计候选做判定、子系统分类和单元生成。
 *
 * 前端入口：项目详情页「LLM 整理」按钮（ProjectDetailPage.tsx:123）
 */
documentsRouter.post("/projects/:projectId/documents/:docId/enrich", async (req, res) => {
  const doc = await requireDocStore(req.params.docId);
  if (!doc || doc.projectId !== req.params.projectId) {
    res.status(404).json({ error: "文档不存在" });
    return;
  }
  const settings = (await readSettings()).llm;
  if (!settings.apiKey || settings.mock) {
    res.status(400).json({ error: "未配置可用的 LLM，无法执行总结/分类" });
    return;
  }
  await mutateStore((data) => {
    const target = data.documents.find((d) => d.id === doc.id);
    if (target) {
      target.useLlm = true;
      target.status = "enriching";
    }
  });
  void runEnrichment(doc.id);
  res.json({ ok: true, status: "enriching" });
});
