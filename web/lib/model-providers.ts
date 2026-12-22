"use client";

/**
 * 模型提供商配置的共享数据源。
 * 模型管理页写入 localStorage，数据分析的模型选择器读取同一份配置实现联动。
 */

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

/**
 * 汇总所有已配置提供商下的模型，供数据分析模型下拉使用。
 * 仅纳入模型 ID 非空的条目，ID 重复时以先出现者为准。
 */
export function getConfiguredModels(): ConfiguredModel[] {
  const providers = loadModelProviders();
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
