/**
 * 评价任务与报告 API。
 *
 * 创建/查询/取消评价任务，人工确认或驳回关系，导出报告。
 */

import { Router } from "express";
import type { Campaign, RelationLevel } from "../types.js";
import { getStore, mutateStore } from "../store.js";
import { newId, nowIso } from "../util/id.js";
import { startCampaignRun, cancelCampaignRun } from "../evaluation/runner.js";
import { campaignCsv, campaignMarkdown, reportFileName } from "../services/report.js";
import { latestDoc, projectCampaigns } from "../services/projects.js";
import {
  listDesignUnits,
  listRequirementAtoms,
  listRequirements,
} from "../storage/contentRepository.js";
import { getPostgresPool } from "../storage/postgres.js";

export const campaignsRouter = Router();

const LEVELS: RelationLevel[] = ["requirement_design"];

/**
 * 创建评价任务。
 *
 * 校验文档/层级/子系统，写入 queued 任务并异步启动 runner。
 *
 * 前端入口：项目详情页「创建评价」、评价页「创建评价」（ProjectDetailPage.tsx:186、EvaluationPage.tsx:130）
 */
campaignsRouter.post("/projects/:projectId/campaigns", async (req, res) => {
  const projectId = req.params.projectId;
  const data = await getStore();
  const project = data.projects.find((p) => p.id === projectId);
  if (!project) {
    res.status(404).json({ error: "项目不存在" });
    return;
  }
  if (data.campaigns.some((c) => c.projectId === projectId && (c.status === "queued" || c.status === "running"))) {
    res.status(409).json({ error: "已有评价任务正在运行，请等待完成或先取消。" });
    return;
  }
  const [requirements, atoms, designs] = await Promise.all([
    listRequirements(getPostgresPool(), projectId),
    listRequirementAtoms(getPostgresPool(), projectId),
    listDesignUnits(getPostgresPool(), projectId),
  ]);
  const requested = Array.isArray(req.body?.levels)
    ? (req.body.levels as string[]).filter((l): l is RelationLevel => LEVELS.includes(l as RelationLevel))
    : [];
  const levels: RelationLevel[] = requested.length ? [...new Set(requested)] : ["requirement_design"];
  if (!requirements.length || !atoms.length) {
    res.status(400).json({ error: "需求→设计评价需要已整理的需求单元和原子需求。" });
    return;
  }
  if (!designs.length) {
    res.status(400).json({ error: "需求→设计评价需要已整理的设计单元。" });
    return;
  }

  const knownSubsystems = new Set<string>([
    ...requirements.map((r) => r.subsystem),
    ...designs.map((d) => d.subsystem),
  ]);
  const subsystems = Array.isArray(req.body?.subsystems)
    ? (req.body.subsystems as unknown[]).filter((s): s is string => typeof s === "string" && knownSubsystems.has(s))
    : [];
  const requestedProfile = String(req.body?.profile ?? "");
  const profile =
    requestedProfile === "economy" || requestedProfile === "quality"
      ? requestedProfile
      : "balanced";

  const stamp = new Date();
  const defaultName = `${levels.includes("requirement_design") ? "需求→设计" : ""}${levels.length === 2 ? " + " : ""
    }${levels.includes("design_code") ? "设计→代码" : ""} · ${String(stamp.getMonth() + 1).padStart(2, "0")}-${String(
      stamp.getDate(),
    ).padStart(2, "0")} ${String(stamp.getHours()).padStart(2, "0")}:${String(stamp.getMinutes()).padStart(2, "0")}`;

  const campaign: Campaign = {
    id: newId("cmp"),
    projectId,
    name: String(req.body?.name ?? "").trim().slice(0, 120) || defaultName,
    levels,
    subsystems,
    profile,
    status: "queued",
    phase: "queued",
    progress: { done: 0, total: 1, message: "任务已排队" },
    provider: "pending",
    model: "",
    method: "llm",
    relations: [],
    coverages: [],
    atomicLinks: [],
    createdAt: nowIso(),
  };

  await mutateStore((store) => {
    store.campaigns.push(campaign);
    const target = store.projects.find((p) => p.id === projectId);
    if (target) target.updatedAt = nowIso();
  });

  void startCampaignRun(campaign.id, projectId);
  res.status(201).json({ campaign });
});

// 前端入口：项目详情页评价历史、报告列表、评价页活动选择（ProjectDetailPage.tsx:44、ReportsPage.tsx:24、EvaluationPage.tsx:45）
campaignsRouter.get("/projects/:projectId/campaigns", async (req, res) => {
  const data = await getStore();
  const campaigns = projectCampaigns(data, req.params.projectId).map((campaign) => ({
    ...campaign,
    relations: [],
    coverages: [],
    atomicLinks: [],
  }));
  res.json({ campaigns });
});

/**
 * 查询评价任务详情。
 *
 * 支持 statusOnly=1 的轻量轮询，避免重复传输完整关系列表。
 *
 * 前端入口：评价页加载活动详情、报告详情页；?statusOnly=1 供评价页轮询进度（EvaluationPage.tsx:49、92、ReportDetailPage.tsx:34）
 */
campaignsRouter.get("/projects/:projectId/campaigns/:campaignId", async (req, res) => {
  const data = await getStore();
  const campaign = data.campaigns.find((c) => c.id === req.params.campaignId && c.projectId === req.params.projectId);
  if (!campaign) {
    res.status(404).json({ error: "评价任务不存在" });
    return;
  }
  if (req.query.statusOnly === "1") {
    const { relations, coverages, atomicLinks, ...rest } = campaign;
    res.json({
      campaign: {
        ...rest,
        relations: [],
        coverages: [],
        atomicLinks: [],
      },
    });
    return;
  }
  res.json({ campaign });
});

// 前端入口：评价页「取消任务」按钮（EvaluationPage.tsx:162）
campaignsRouter.post("/projects/:projectId/campaigns/:campaignId/cancel", async (req, res) => {
  const data = await getStore();
  const campaign = data.campaigns.find((c) => c.id === req.params.campaignId && c.projectId === req.params.projectId);
  if (!campaign) {
    res.status(404).json({ error: "评价任务不存在" });
    return;
  }
  const cancelled = cancelCampaignRun(campaign.id);
  if (!cancelled) {
    res.status(400).json({ error: "任务不在运行中" });
    return;
  }
  res.json({ ok: true });
});

// 前端入口：评价页「确认判定/驳回」按钮
campaignsRouter.patch("/projects/:projectId/campaigns/:campaignId/coverages/:coverageId", async (req, res) => {
  const reviewStatus = req.body?.reviewStatus;
  if (!["pending", "accepted", "rejected"].includes(reviewStatus)) {
    res.status(400).json({ error: "reviewStatus 必须为 pending / accepted / rejected" });
    return;
  }
  const note = req.body?.reviewNote !== undefined ? String(req.body.reviewNote).slice(0, 500) : undefined;
  const result = await mutateStore((store) => {
    const campaign = store.campaigns.find(
      (c) => c.id === req.params.campaignId && c.projectId === req.params.projectId,
    );
    if (!campaign) return undefined;
    const coverage = campaign.coverages?.find((item) => item.id === req.params.coverageId);
    if (!coverage) return undefined;
    coverage.reviewStatus = reviewStatus;
    if (note !== undefined) coverage.reviewNote = note;
    return { coverage, summary: campaign.summary };
  });
  if (!result) {
    res.status(404).json({ error: "覆盖条目不存在" });
    return;
  }
  res.json(result);
});

// 前端入口：报告页「导出 MD/CSV」、报告详情页「导出 Markdown」（ReportsPage.tsx:141、ReportDetailPage.tsx:93）
campaignsRouter.get("/projects/:projectId/campaigns/:campaignId/export", async (req, res) => {
  const data = await getStore();
  const campaign = data.campaigns.find((c) => c.id === req.params.campaignId && c.projectId === req.params.projectId);
  if (!campaign) {
    res.status(404).json({ error: "评价任务不存在" });
    return;
  }
  const project = data.projects.find((p) => p.id === req.params.projectId);
  const srs = latestDoc(data, req.params.projectId, "srs");
  const sdd = latestDoc(data, req.params.projectId, "sdd");
  const format = String(req.query.format ?? "md");
  if (format === "csv") {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${reportFileName(campaign, "csv")}"`);
    res.send(`\ufeff${campaignCsv(campaign)}`);
    return;
  }
  if (format === "json") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${reportFileName(campaign, "json")}"`);
    res.send(
      JSON.stringify(
        {
          project: project ? { id: project.id, name: project.name } : null,
          campaign,
          documents: {
            srs: srs ? { originalName: srs.originalName, version: srs.version, count: srs.requirements.length } : null,
            sdd: sdd ? { originalName: sdd.originalName, version: sdd.version, count: sdd.designUnits.length } : null,
          },
        },
        null,
        2,
      ),
    );
    return;
  }
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${reportFileName(campaign, "md")}"`);
  res.send(campaignMarkdown(campaign, project?.name ?? "未命名项目", { srs, sdd }));
});
