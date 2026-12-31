"use client";

/**
 * 模型提供商配置的共享数据源。
 * 配置持久化在后端（按用户隔离，apiKey 加密落库）；模型管理页读写服务端，
 * 并镜像到 localStorage 以保持跨组件 / storage 事件联动（迁移旧数据后回退读取）。
 */
import { api } from "@/lib/api";

export const MODEL_PROVIDERS_STORAGE_KEY = "deepnote.modelProviders";

export type ProviderKind = "account" | "builtin" | "custom";
export type ProviderStatus = "logged-in" | "unconfigured" | "configured";

export interface ReasoningLevel {
  level: string;
  apiValue: string;
}

export interface ModelEntry {
  modelId: string;
  displayName: string;
  contextWindow: string;
  maxOutput: string;
  inputText: boolean;
  inputImage: boolean;
  reasoning: boolean;
  reasoningLevels: ReasoningLevel[];
}

export interface ModelProvider {
  id: string;
  kind: ProviderKind;
  name: string;
  status: ProviderStatus;
  providerKey?: string;
  apiKey?: string;
  providerId?: string;
  displayName?: string;
  protocol?: string;
  apiBaseUrl?: string;
  models: ModelEntry[];
}

/** 旧版内置的演示提供商 ID：加载时过滤掉，避免再次展示假数据。 */
const DEMO_PROVIDER_IDS = new Set(["deepseek-account", "deepseek-api", "haiercash"]);

/** 读取已保存的提供商（过滤演示假数据）。 */
export function loadModelProviders(): ModelProvider[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MODEL_PROVIDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return (parsed as ModelProvider[]).filter((p) => p && !DEMO_PROVIDER_IDS.has(p.id));
    }
  } catch {
    // ignore malformed storage
  }
  return [];
}

/** 数据分析模型选择器用的扁平模型项。 */
export interface ConfiguredModel {
  /** 稳定唯一 id：providerId::modelId（同一模型不同提供商可区分）。 */
  id: string;
  /** 下拉展示名：优先显示名称，回退到模型 ID。 */
  label: string;
  /** 模型 ID（真实调用时使用）。 */
  modelId: string;
  /** 所属提供商名称，用于分组/提示。 */
  providerName: string;
  /** 以下字段供 AI harness 调用后端代理时使用。 */
  apiKey: string;
  apiBaseUrl: string;
  protocol: string;
  providerKind: ProviderKind;
  providerKey: string;
}

/** 读取服务端持久化的提供商配置（按用户隔离）。 */
export function fetchModelProviders() {
  return api<{ providers: ModelProvider[] }>(`/api/ai/model-providers`);
}

/** 整体替换服务端提供商配置（apiKey 服务端 Fernet 加密落库）。 */
export function saveModelProviders(providers: ModelProvider[]) {
  return api<{ providers: ModelProvider[] }>(`/api/ai/model-providers`, {
    method: "PUT",
    body: JSON.stringify({ providers }),
  });
}

/** 汇总指定提供商列表下的模型（同 getConfiguredModels，但数据来源由调用方决定）。 */
export function getConfiguredModelsFrom(providers: ModelProvider[]): ConfiguredModel[] {
  const seen = new Set<string>();
  const result: ConfiguredModel[] = [];
  for (const provider of providers) {
    for (const model of provider.models ?? []) {
      const modelId = (model.modelId ?? "").trim();
      if (!modelId) continue;
      const id = `${provider.id}::${modelId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      result.push({
        id,
        label: (model.displayName ?? "").trim() || modelId,
        modelId,
        providerName: provider.name,
        apiKey: provider.apiKey ?? "",
        apiBaseUrl: provider.apiBaseUrl ?? "",
        protocol: provider.protocol ?? "openai-chat",
        providerKind: provider.kind ?? "custom",
        providerKey: provider.providerKey ?? "",
      });
    }
  }
  return result;
}

/**
 * 汇总所有已配置提供商下的模型，供数据分析模型下拉使用。
 * 仅纳入模型 ID 非空的条目，ID 重复时以先出现者为准。
 */
export function getConfiguredModels(): ConfiguredModel[] {
  return getConfiguredModelsFrom(loadModelProviders());
}
