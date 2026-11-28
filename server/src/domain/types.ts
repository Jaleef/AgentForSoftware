/**
 * 新领域模型。
 *
 * Requirement / RequirementAtom / DesignUnit / AtomicLink / Coverage 是后续
 * API、Repository 和评价引擎的最终类型。旧 types.ts 中的兼容类型会在切换
 * 步骤删除，新代码不要继续引用 RequirementUnit.obligations 或 Relation。
 */

import type {
  DbField,
  DesignUnitType,
  RequirementType,
  SourceLocation,
} from "../types.js";

export type ReviewStatus = "pending" | "confirmed";
export type CoverageStatus =
  | "satisfied"
  | "partial"
  | "missing"
  | "mismatch"
  | "divergent"
  | "unknown";
export type CoverageLevel = "requirement_design" | "design_code";

/** 原需求：一条文档需求点经 LLM/规则整理后的稳定实体。 */
export interface Requirement {
  id: string;
  projectId: string;
  documentId: string;
  code: string;
  type: RequirementType;
  subsystem: string;
  title: string;
  summary: string;
  description: string;
  detail: string;
  testSpec: string;
  chapter: string;
  chapterPath: string[];
  sourceLocation: SourceLocation;
  sourceId: string;
  parentSourceId: string;
  confidence: number;
  origin: "rule" | "llm" | "manual";
  reviewStatus: ReviewStatus;
  reviewNote: string;
  atomIds: string[];
  atomCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * 原子需求：从 Requirement 拆分出的单条可核验要求。
 *
 * text 是用于匹配的原子陈述；sourceQuote 是原文引用；embedding 只应在服务端
 * 持久化和检索时使用，API 序列化时剥离。
 */
export interface RequirementAtom {
  id: string;
  projectId: string;
  requirementId: string;
  ordinal: number;
  text: string;
  sourceQuote: string;
  chapter: string;
  chapterPath: string[];
  sourceLocation: SourceLocation;
  sourceId: string;
  sourcePointId?: string;
  embedding?: number[];
  embeddingModel?: string;
  embeddingDim?: number;
  embeddedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** 设计单元：设计文档中的可独立评价单元，不再拆成设计原子。 */
export interface DesignUnit {
  id: string;
  projectId: string;
  documentId: string;
  code: string;
  type: DesignUnitType;
  subsystem: string;
  name: string;
  summary: string;
  description: string;
  detail: string;
  sourceQuote: string;
  interfaceText: string;
  input: string;
  output: string;
  capabilities: string[];
  fields: DbField[];
  keywords: string[];
  chapter: string;
  chapterPath: string[];
  sourceLocation: SourceLocation;
  sourceId: string;
  parentSourceId: string;
  confidence: number;
  origin: "rule" | "llm" | "manual";
  reviewStatus: ReviewStatus;
  reviewNote: string;
  embedding?: number[];
  embeddingModel?: string;
  embeddingDim?: number;
  embeddedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** 一个原子需求对一个设计单元的实现判断。 */
export interface AtomicLink {
  id: string;
  campaignId: string;
  projectId: string;
  atomId: string;
  requirementId: string;
  designId: string;
  status: "covered" | "partial" | "conflicting";
  confidence: number;
  evidence: string;
  method: "llm" | "heuristic";
  createdAt: string;
}

export interface AtomCoverage {
  atomId: string;
  text: string;
  status: "covered" | "partial" | "conflicting" | "missing";
  coveredBy: string[];
}

export interface DesignContribution {
  designId: string;
  designCode: string;
  designName: string;
  coveredAtomIds: string[];
  partialAtomIds: string[];
  conflictingAtomIds: string[];
  contributionRatio: number;
  evidence: string;
  confidence: number;
}

/** 需求级/设计级评价聚合，由 AtomicLink 计算得到。 */
export interface Coverage {
  id: string;
  campaignId: string;
  level: CoverageLevel;
  sourceId: string;
  sourceCode: string;
  sourceName: string;
  sourceType: string;
  sourceSubsystem: string;
  targetIds: string[];
  targetCodes: string[];
  targetNames: string[];
  status: CoverageStatus;
  confidence: number;
  severity: "P0" | "P1" | "P2" | "none";
  rationale: string;
  evidence: string;
  gaps: string[];
  suggestions: string;
  method: "llm" | "heuristic";
  reviewStatus: "pending" | "accepted" | "rejected";
  reviewNote: string;
  coverageRatio: number;
  atomCoverages: AtomCoverage[];
  designContributions: DesignContribution[];
  createdAt: string;
}
