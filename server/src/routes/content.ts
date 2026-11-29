/**
 * Requirement / DesignUnit API。
 *
 * 读写 PostgreSQL 四表中的需求、原子和设计单元；手工新增只接受显式原子/
 * 能力输入，不用规则回退。
 */

import { Router } from "express";
import type { Request, Response } from "express";
import type { DesignUnit, Requirement, RequirementAtom } from "../domain/types.js";
import { assembleRequirementAtoms, applyRequirementAtoms } from "../domain/requirementAtoms.js";
import { getPostgresPool } from "../storage/postgres.js";
import {
  deleteDesignUnit,
  deleteRequirement,
  getDesignUnit,
  getRequirement,
  listDesignUnits,
  listRequirementAtoms,
  listRequirements,
  saveDesignUnits,
  saveRequirementAtoms,
  saveRequirements,
} from "../storage/contentRepository.js";
import { getStore } from "../store.js";
import { newId, nowIso } from "../util/id.js";
import { cleanText } from "../util/text.js";
import type { DesignUnitType, RequirementType } from "../types.js";

export const contentRouter = Router();

function getPool() {
  return getPostgresPool();
}

function nextCode(prefix: string, codes: string[]): string {
  let max = 0;
  for (const code of codes) {
    const match = code.match(new RegExp(`^${prefix}-(\\d+)$`));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

async function latestDocumentId(projectId: string, kind: "srs" | "sdd"): Promise<string | undefined> {
  const data = await getStore();
  return data.documents
    .filter((doc) => doc.projectId === projectId && doc.kind === kind)
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0]?.id;
}

function atomDrafts(input: unknown): Array<{ text: string; sourceQuote?: string }> {
  if (!Array.isArray(input)) return [];
  const result: Array<{ text: string; sourceQuote?: string }> = [];
  for (const item of input) {
    if (typeof item === "string") {
      result.push({ text: item });
    } else if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const text = cleanText(String(record.text ?? ""));
      const quote = cleanText(String(record.sourceQuote ?? record.quote ?? ""));
      if (text) result.push({ text, ...(quote ? { sourceQuote: quote } : {}) });
    }
  }
  return result;
}

async function getRequirementOr404(req: Request, res: Response): Promise<Requirement | undefined> {
  const requirement = await getRequirement(getPool(), req.params.projectId, req.params.requirementId);
  if (!requirement) {
    res.status(404).json({ error: "需求不存在" });
    return undefined;
  }
  return requirement;
}

async function listRequirementsHandler(req: Request, res: Response): Promise<void> {
  const [requirements, atoms] = await Promise.all([
    listRequirements(getPool(), req.params.projectId),
    listRequirementAtoms(getPool(), req.params.projectId),
  ]);
  res.json({ requirements, atoms });
}

contentRouter.get("/projects/:projectId/requirements", listRequirementsHandler);

contentRouter.get("/projects/:projectId/requirements/:requirementId", async (req, res) => {
  const requirement = await getRequirementOr404(req, res);
  if (!requirement) return;
  const atoms = await listRequirementAtoms(getPool(), req.params.projectId);
  res.json({ requirement, atoms: atoms.filter((atom) => atom.requirementId === requirement.id) });
});

contentRouter.post("/projects/:projectId/requirements", async (req, res) => {
  const projectId = req.params.projectId;
  const description = cleanText(String(req.body?.description ?? ""));
  const drafts = atomDrafts(req.body?.atoms);
  if (!description) {
    res.status(400).json({ error: "需求描述不能为空" });
    return;
  }
  if (!drafts.length) {
    res.status(400).json({ error: "手工需求必须提供至少一个 atoms[].text" });
    return;
  }
  const documentId = await latestDocumentId(projectId, "srs");
  if (!documentId) {
    res.status(400).json({ error: "请先上传需求文档" });
    return;
  }
  const existing = await listRequirements(getPool(), projectId);
  const type = String(req.body?.type ?? "其他需求") as RequirementType;
  const now = nowIso();
  const requirement: Requirement = {
    id: newId("req"),
    projectId,
    documentId,
    code: nextCode("SRS-MAN", existing.map((item) => item.code)),
    type,
    subsystem: cleanText(String(req.body?.subsystem ?? "全局")) || "全局",
    title: cleanText(String(req.body?.title ?? "")) || cleanText(description).slice(0, 64),
    summary: cleanText(String(req.body?.summary ?? "")) || cleanText(description).slice(0, 120),
    description,
    detail: cleanText(String(req.body?.detail ?? "")),
    testSpec: cleanText(String(req.body?.testSpec ?? "")),
    chapter: "手工补充",
    chapterPath: ["手工补充"],
    sourceLocation: { page: 0, line: 0 },
    sourceId: cleanText(String(req.body?.sourceId ?? "")),
    parentSourceId: "",
    confidence: 1,
    origin: "manual",
    reviewStatus: "confirmed",
    reviewNote: cleanText(String(req.body?.reviewNote ?? "")),
    atomIds: [],
    atomCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  let atoms: RequirementAtom[];
  try {
    atoms = assembleRequirementAtoms(requirement, drafts);
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  const saved = applyRequirementAtoms(requirement, atoms);
  await saveRequirements(getPool(), [saved]);
  await saveRequirementAtoms(getPool(), atoms);
  res.status(201).json({ requirement: saved, atoms });
});

contentRouter.patch("/projects/:projectId/requirements/:requirementId", async (req, res) => {
  const requirement = await getRequirementOr404(req, res);
  if (!requirement) return;
  const updated: Requirement = {
    ...requirement,
    type: req.body?.type !== undefined ? (String(req.body.type) as RequirementType) : requirement.type,
    subsystem: req.body?.subsystem !== undefined ? cleanText(String(req.body.subsystem)) : requirement.subsystem,
    title: req.body?.title !== undefined ? cleanText(String(req.body.title)) : requirement.title,
    summary: req.body?.summary !== undefined ? cleanText(String(req.body.summary)) : requirement.summary,
    reviewStatus:
      req.body?.reviewStatus === "confirmed" || req.body?.reviewStatus === "pending"
        ? req.body.reviewStatus
        : requirement.reviewStatus,
    reviewNote: req.body?.reviewNote !== undefined ? cleanText(String(req.body.reviewNote)) : requirement.reviewNote,
    updatedAt: nowIso(),
  };
  await saveRequirements(getPool(), [updated]);
  res.json({ requirement: updated });
});

contentRouter.delete("/projects/:projectId/requirements/:requirementId", async (req, res) => {
  const deleted = await deleteRequirement(getPool(), req.params.projectId, req.params.requirementId);
  if (!deleted) {
    res.status(404).json({ error: "需求不存在" });
    return;
  }
  res.json({ ok: true });
});

contentRouter.get("/projects/:projectId/design-units", async (req, res) => {
  res.json({ designUnits: await listDesignUnits(getPool(), req.params.projectId) });
});

contentRouter.get("/projects/:projectId/design-units/:designId", async (req, res) => {
  const design = await getDesignUnit(getPool(), req.params.projectId, req.params.designId);
  if (!design) {
    res.status(404).json({ error: "设计单元不存在" });
    return;
  }
  res.json({ designUnit: design });
});

contentRouter.post("/projects/:projectId/design-units", async (req, res) => {
  const projectId = req.params.projectId;
  const name = cleanText(String(req.body?.name ?? ""));
  const description = cleanText(String(req.body?.description ?? ""));
  if (!name || !description) {
    res.status(400).json({ error: "设计名称和描述不能为空" });
    return;
  }
  const documentId = await latestDocumentId(projectId, "sdd");
  if (!documentId) {
    res.status(400).json({ error: "请先上传设计文档" });
    return;
  }
  const existing = await listDesignUnits(getPool(), projectId);
  const now = nowIso();
  const design: DesignUnit = {
    id: newId("dsg"),
    projectId,
    documentId,
    code: nextCode("SDD-MAN", existing.map((item) => item.code)),
    type: String(req.body?.type ?? "模块") as DesignUnitType,
    subsystem: cleanText(String(req.body?.subsystem ?? "全局")) || "全局",
    name,
    summary: cleanText(String(req.body?.summary ?? "")) || description.slice(0, 160),
    description,
    detail: cleanText(String(req.body?.detail ?? "")),
    sourceQuote: description.slice(0, 500),
    interfaceText: cleanText(String(req.body?.interfaceText ?? "")),
    input: cleanText(String(req.body?.input ?? "")),
    output: cleanText(String(req.body?.output ?? "")),
    capabilities: Array.isArray(req.body?.capabilities)
      ? req.body.capabilities.map((item: unknown) => cleanText(String(item))).filter(Boolean).slice(0, 12)
      : [],
    fields: [],
    keywords: [],
    chapter: "手工补充",
    chapterPath: ["手工补充"],
    sourceLocation: { page: 0, line: 0 },
    sourceId: cleanText(String(req.body?.sourceId ?? "")),
    parentSourceId: "",
    confidence: 1,
    origin: "manual",
    reviewStatus: "confirmed",
    reviewNote: cleanText(String(req.body?.reviewNote ?? "")),
    createdAt: now,
    updatedAt: now,
  };
  await saveDesignUnits(getPool(), [design]);
  res.status(201).json({ designUnit: design });
});

contentRouter.patch("/projects/:projectId/design-units/:designId", async (req, res) => {
  const design = await getDesignUnit(getPool(), req.params.projectId, req.params.designId);
  if (!design) {
    res.status(404).json({ error: "设计单元不存在" });
    return;
  }
  const updated: DesignUnit = {
    ...design,
    name: req.body?.name !== undefined ? cleanText(String(req.body.name)) : design.name,
    summary: req.body?.summary !== undefined ? cleanText(String(req.body.summary)) : design.summary,
    capabilities: Array.isArray(req.body?.capabilities)
      ? req.body.capabilities.map((item: unknown) => cleanText(String(item))).filter(Boolean).slice(0, 12)
      : design.capabilities,
    reviewStatus:
      req.body?.reviewStatus === "confirmed" || req.body?.reviewStatus === "pending"
        ? req.body.reviewStatus
        : design.reviewStatus,
    reviewNote: req.body?.reviewNote !== undefined ? cleanText(String(req.body.reviewNote)) : design.reviewNote,
    updatedAt: nowIso(),
  };
  await saveDesignUnits(getPool(), [updated]);
  res.json({ designUnit: updated });
});

contentRouter.delete("/projects/:projectId/design-units/:designId", async (req, res) => {
  const deleted = await deleteDesignUnit(getPool(), req.params.projectId, req.params.designId);
  if (!deleted) {
    res.status(404).json({ error: "设计单元不存在" });
    return;
  }
  res.json({ ok: true });
});
