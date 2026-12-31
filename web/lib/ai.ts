import { API_BASE, api, getToken } from "@/lib/api";
import type { ConfiguredModel } from "@/lib/model-providers";

/** 一条对话消息。role 为 user / assistant / system。 */
export interface AiChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  /** 附加截图（data:image/*;base64 URL），一般只随最新一条用户消息发送。 */
  images?: string[];
}

export interface AiChatResult {
  reply: string;
  code: string;
  /** 代码块的围栏语言标签（如 python/sql），无标签时为空。 */
  codeLanguage?: string;
  model: string;
  /** 本轮实际注入上下文的历史参考内容 ID。 */
  usedReferences?: number[];
  /** 注入参考的来源明细（标题 / 语言 / 来源笔记 / 单元序号），用于标注内容来源。 */
  referenceDetails?: AiReferenceDetail[];
  /** Agentic 检索过程（非 Agentic 轮次为空数组）。 */
  agentSteps?: AiAgentStep[];
}

/** Agentic 检索的一步：Thought / Action（检索词）/ Observation（命中）。 */
export interface AiAgentStep {
  step: number;
  /** 调用的工具：search_references（历史参考）或 search_data_dictionary（数据字典）。 */
  tool?: string;
  thought: string;
  query: string;
  /** 本次检索命中的条目（参考标题或「库.表」表名）。 */
  found: string[];
}

/** 一条被注入上下文的参考内容的来源明细。 */
export interface AiReferenceDetail {
  id: number;
  title: string;
  language: string;
  /** 参考内容来源笔记名（原笔记已删除时为空串）。 */
  notebookName: string;
  /** 来源笔记 ID，用于「内容来源」跳转到原笔记片段。 */
  notebookId?: number | null;
  /** 来源单元 ID，配合 notebookId 定位到具体单元。 */
  cellId?: string;
  /** 参考内容来源单元序号（1 起；无法定位时为 null）。 */
  cellIndex?: number | null;
}

/**
 * 调用后端 AI 代理：把当前选中模型的连接配置、对话历史与当前单元代码交给
 * 服务端，由服务端按协议转发到 LLM。API KEY 随请求体传输，不会暴露给第三方网关。
 */
/** 从模型提供商发现可用模型列表（OpenAI 兼容 /models 端点）。 */
export function discoverModels(model: ConfiguredModel): Promise<{ id: string; name: string }[]> {
  return api<{ models: { id: string; name: string }[] }>("/api/ai/models", {
    method: "POST",
    body: JSON.stringify({
      protocol: model.protocol,
      apiBaseUrl: model.apiBaseUrl,
      apiKey: model.apiKey,
      modelId: model.modelId,
      providerKind: model.providerKind,
      providerKey: model.providerKey,
    }),
  }).then((res) => res.models);
}

function aiRequestBody(input: {
  messages: AiChatMessage[];
  currentCode: string;
  language: "python" | "sql";
  model: ConfiguredModel;
  referenceIds?: number[];
  autoRecall?: boolean;
  agenticRecall?: boolean;
  dictionaryKnowledge?: boolean;
}) {
  return {
    messages: input.messages,
    currentCode: input.currentCode,
    language: input.language,
    referenceIds: input.referenceIds ?? [],
    autoRecall: Boolean(input.autoRecall),
    agenticRecall: Boolean(input.agenticRecall),
    dictionaryKnowledge: Boolean(input.dictionaryKnowledge),
    provider: {
      protocol: input.model.protocol,
      apiBaseUrl: input.model.apiBaseUrl,
      apiKey: input.model.apiKey,
      modelId: input.model.modelId,
      providerKind: input.model.providerKind,
      providerKey: input.model.providerKey,
    },
  };
}

export function chatWithAI(input: {
  messages: AiChatMessage[];
  currentCode: string;
  language: "python" | "sql";
  model: ConfiguredModel;
  referenceIds?: number[];
  autoRecall?: boolean;
  agenticRecall?: boolean;
  dictionaryKnowledge?: boolean;
}): Promise<AiChatResult> {
  return api<AiChatResult>("/api/ai/chat", {
    method: "POST",
    body: JSON.stringify(aiRequestBody(input)),
  });
}

/**
 * 流式调用后端 AI 代理：解析 SSE 的 delta / status / done / error 事件，
 * 每收到一段文本立即回调 onDelta（Agentic 模式的检索进度走 onStatus），
 * 最终返回完整结果与代码块。
 */
export async function streamChatWithAI(
  input: {
    messages: AiChatMessage[];
    currentCode: string;
    language: "python" | "sql";
    model: ConfiguredModel;
    referenceIds?: number[];
    autoRecall?: boolean;
    agenticRecall?: boolean;
    dictionaryKnowledge?: boolean;
  },
  onDelta: (text: string) => void,
  signal?: AbortSignal,
  onStatus?: (text: string) => void
): Promise<AiChatResult> {
  const headers = new Headers({ "Content-Type": "application/json" });
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/ai/chat/stream`, {
      method: "POST",
      headers,
      body: JSON.stringify(aiRequestBody(input)),
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new Error("无法连接后端服务，请确认 FastAPI 已启动");
  }
  if (!response.ok) {
    let detail = `请求失败 (${response.status})`;
    try {
      const body = await response.json();
      if (body?.detail) detail = body.detail;
    } catch {
      // keep generic message
    }
    throw new Error(detail);
  }
  if (!response.body) throw new Error("模型服务未返回流式内容");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let doneResult: AiChatResult | null = null;
  let streamError = "";

  const handleEvent = (event: string, data: string) => {
    if (!data) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    if (event === "delta" && typeof payload.text === "string") {
      fullText += payload.text;
      onDelta(payload.text);
    } else if (event === "status" && typeof payload.text === "string") {
      onStatus?.(payload.text);
    } else if (event === "error") {
      streamError = String(payload.message ?? "模型流式返回失败");
    } else if (event === "done") {
      doneResult = {
        reply: String(payload.reply ?? fullText),
        code: String(payload.code ?? ""),
        codeLanguage: String(payload.codeLanguage ?? ""),
        model: String(payload.model ?? input.model.modelId),
        usedReferences: Array.isArray(payload.usedReferences)
          ? (payload.usedReferences as number[])
          : [],
        referenceDetails: Array.isArray(payload.referenceDetails)
          ? (payload.referenceDetails as AiReferenceDetail[])
          : [],
        agentSteps: Array.isArray(payload.agentSteps)
          ? (payload.agentSteps as AiAgentStep[])
          : [],
      };
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const raw = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const lines = raw.split("\n");
      let event = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      handleEvent(event, dataLines.join("\n"));
      boundary = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) {
    const lines = buffer.trim().split("\n");
    let event = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    handleEvent(event, dataLines.join("\n"));
  }
  if (streamError) throw new Error(streamError);
  if (doneResult) return doneResult;
  const blocks = parseAiReplyBlocks(fullText);
  const firstCode = blocks.find((b) => b.type === "code");
  return {
    reply: fullText,
    code: firstCode?.type === "code" ? firstCode.code : "",
    codeLanguage: firstCode?.type === "code" ? firstCode.language : "",
    model: input.model.modelId,
  };
}

/** 流式回复事件：直接驱动 notebook 中的 AI 单元创建与更新。 */
export type AiStreamEvent =
  | { type: "start" }
  | { type: "delta"; text: string }
  | {
      type: "done";
      reply: string;
      model: string;
      /** 本轮用户消息的 clientId，供生成单元关联采纳反馈。 */
      clientId?: string;
      /** 本轮注入参考的来源明细，用于在生成的 Markdown 单元中标注内容来源。 */
      referenceDetails?: AiReferenceDetail[];
      /** Agentic 检索过程，持久化到生成单元供「查看思考与决策」弹窗展示。 */
      agentSteps?: AiAgentStep[];
    }
  | { type: "cancel" };

/** AI 回复按代码块切分为 Markdown / Python / SQL 段落，用于直接生成对应单元。 */
export type AiReplySegment =
  | { type: "markdown"; text: string }
  | { type: "code"; language: "python" | "sql"; code: string };

const AI_FENCE_RE = /```([A-Za-z0-9+#_-]*)\s*\n([\s\S]*?)```/g;

export function parseAiReplyBlocks(reply: string): AiReplySegment[] {
  const segments: AiReplySegment[] = [];
  const source = reply || "";
  let cursor = 0;
  AI_FENCE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = AI_FENCE_RE.exec(source)) !== null) {
    const before = source.slice(cursor, match.index).trim();
    if (before) segments.push({ type: "markdown", text: before });
    const tag = (match[1] || "").toLowerCase();
    const code = match[2].replace(/\n$/, "").trimEnd();
    if (tag === "sql") {
      segments.push({ type: "code", language: "sql", code });
    } else if (tag === "python" || tag === "py" || !tag) {
      segments.push({ type: "code", language: "python", code });
    } else {
      // 非 Python / SQL 代码块按 Markdown 原文保留，避免丢失内容。
      segments.push({ type: "markdown", text: match[0] });
    }
    cursor = match.index + match[0].length;
  }
  const tail = source.slice(cursor).trim();
  if (tail) segments.push({ type: "markdown", text: tail });
  return segments;
}
