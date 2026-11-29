/**
 * 评价任务后台运行器。
 *
 * 加载 PostgreSQL 新内容表，走原子级检索 + LLM 判定 + Coverage 聚合。
 * 不再回退到旧评价引擎或启发式规则。
 */

import type { Campaign } from "../types.js";
import { LlmClient } from "../llm/client.js";
import { atomJudgeBatchSize } from "./atomJudgement.js";
import { evaluateContent } from "./contentEvaluation.js";
import { getStore, mutateStore, readSettings } from "../store.js";
import {
  listDesignUnits,
  listRequirementAtoms,
  listRequirements,
} from "../storage/contentRepository.js";
import { getPostgresPool } from "../storage/postgres.js";
import { nowIso } from "../util/id.js";

const controllers = new Map<string, AbortController>();

export function cancelCampaignRun(campaignId: string): boolean {
  const controller = controllers.get(campaignId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function isCampaignRunning(campaignId: string): boolean {
  return controllers.has(campaignId);
}

/**
 * 后台启动一次评价任务。
 *
 * 新链路要求：
 * - 已有 Requirement + RequirementAtom + DesignUnit；
 * - 所有原子/设计已有 embedding；
 * - LLM 可用；
 * - 只支持 requirement_design 层级。
 */
export async function startCampaignRun(campaignId: string, projectId: string): Promise<void> {
  const controller = new AbortController();
  controllers.set(campaignId, controller);

  const update = async (patch: (campaign: Campaign) => void): Promise<void> => {
    await mutateStore((data) => {
      const campaign = data.campaigns.find((c) => c.id === campaignId && c.projectId === projectId);
      if (campaign) patch(campaign);
    });
  };

  let client: LlmClient | undefined;
  try {
    const store = await getStore();
    const campaign = store.campaigns.find((c) => c.id === campaignId && c.projectId === projectId);
    if (!campaign) throw new Error("评价任务不存在");
    if (campaign.levels.includes("design_code")) {
      throw new Error("设计→代码评价尚未迁移到新链路，请只选择“需求→设计”。");
    }
    const settings = (await readSettings()).llm;
    if (settings.mock || !settings.apiKey || !settings.baseUrl || !settings.model) {
      throw new Error("未配置可用 LLM，无法执行评价。");
    }
    client = new LlmClient(settings);
    await client.testConnection();
    client.resetUsage();

    const pool = getPostgresPool();
    const [requirements, atoms, designs] = await Promise.all([
      listRequirements(pool, projectId),
      listRequirementAtoms(pool, projectId),
      listDesignUnits(pool, projectId),
    ]);
    if (!requirements.length) throw new Error("没有可评价的需求单元，请先整理需求文档。");
    if (!atoms.length) throw new Error("没有可评价的原子需求，请先整理需求文档。");
    if (!designs.length) throw new Error("没有可评价的设计单元，请先整理设计文档。");

    await update((c) => {
      c.status = "running";
      c.phase = "preparing";
      c.startedAt = nowIso();
      c.progress = { done: 0, total: 1, message: "正在准备原子需求与设计索引…" };
      c.provider = "openai-compatible";
      c.model = settings.model;
      c.profile = c.profile ?? "balanced";
    });

    const result = await evaluateContent(
      pool,
      campaign.id,
      projectId,
      requirements,
      atoms,
      designs,
      client,
      {
        signal: controller.signal,
        batchSize: atomJudgeBatchSize(),
        onProgress: (phase, done, total, message) => {
          void update((c) => {
            c.phase = phase;
            c.progress = { done, total, message };
          });
        },
      },
    );

    await update((c) => {
      c.status = "completed";
      c.phase = "completed";
      c.coverages = result.coverages;
      c.atomicLinks = result.links;
      c.relations = [];
      c.summary = result.summary;
      c.method = "llm";
      c.warnings = result.warnings;
      c.usage = client?.usage;
      c.progress = {
        done: 1,
        total: 1,
        message: `已完成 ${result.coverages.length} 条需求覆盖判定`,
      };
      c.finishedAt = nowIso();
    });
  } catch (err) {
    const aborted = controller.signal.aborted;
    await update((c) => {
      c.status = aborted ? "cancelled" : "failed";
      c.error = aborted ? "任务已取消" : (err as Error).message;
      c.finishedAt = nowIso();
      c.usage = client?.usage;
      c.progress = { done: 0, total: 1, message: aborted ? "任务已取消" : "评价失败" };
    }).catch(() => undefined);
    if (!aborted) console.error("[campaign]", err);
  } finally {
    controllers.delete(campaignId);
  }
}

export function recoverInterruptedCampaigns(): void {
  void mutateStore((data) => {
    for (const campaign of data.campaigns) {
      if (campaign.status === "running" || campaign.status === "queued") {
        campaign.status = "failed";
        campaign.error = "服务重启导致任务中断，请重新创建评价。";
        campaign.finishedAt = nowIso();
        campaign.progress = { done: 0, total: 1, message: "任务中断" };
      }
    }
  });
}
