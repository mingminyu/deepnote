import { api } from "@/lib/api";

export interface AiSessionMessage {
  clientId: string;
  role: "user" | "assistant" | "system";
  content: string;
  images?: string[];
  modelId?: string;
  modelLabel?: string;
  usedReferences?: number[];
  /** compact 表示压缩摘要气泡。 */
  kind?: "compact";
  /** AI 生成代码单元的执行结果：success / error。 */
  executionStatus?: string;
  /** 本轮参考内容的采纳反馈。 */
  feedback?: "" | "adopted" | "rejected";
  feedbackAt?: string | null;
  createdAt?: string;
}

export interface AiSessionInfo {
  id: number;
  notebookId: number;
  goal: string;
  planMode: boolean;
  modelId: string;
  modelLabel: string;
  providerKind: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiSessionPayload {
  goal: string;
  planMode: boolean;
  modelId: string;
  modelLabel: string;
  providerKind: string;
  messages: AiSessionMessage[];
}

export interface AiSessionResponse {
  session: AiSessionInfo | null;
  messages: AiSessionMessage[];
}

export interface ReferenceFeedbackStat {
  referenceId: number;
  title: string;
  adopted: number;
  rejected: number;
  total: number;
  adoptionRate: number;
  rejectedStreak: number;
  needsReview: boolean;
  lastFeedbackAt: string | null;
}

export interface ReferenceFeedbackResponse {
  items: ReferenceFeedbackStat[];
  needsReviewCount: number;
  reviewThreshold: number;
}

export function getAiSession(notebookId: number): Promise<AiSessionResponse> {
  return api<AiSessionResponse>(`/api/notebooks/${notebookId}/ai-session`);
}

export function saveAiSession(
  notebookId: number,
  payload: AiSessionPayload
): Promise<AiSessionResponse> {
  return api<AiSessionResponse>(`/api/notebooks/${notebookId}/ai-session`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function clearAiSession(notebookId: number): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/api/notebooks/${notebookId}/ai-session`, {
    method: "DELETE",
  });
}

export function submitAiFeedback(input: {
  notebookId: number;
  clientId: string;
  feedback: "adopted" | "rejected" | "cleared";
  source?: "manual" | "auto_exec";
}): Promise<{
  clientId: string;
  feedback: string;
  referenceIds: number[];
  stats: Record<
    string,
    {
      adopted: number;
      rejected: number;
      total: number;
      adoptionRate: number;
      rejectedStreak: number;
      needsReview: boolean;
      lastFeedbackAt: string | null;
    }
  >;
}> {
  return api("/api/ai/feedback", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getReferenceFeedback(): Promise<ReferenceFeedbackResponse> {
  return api<ReferenceFeedbackResponse>("/api/ai/reference-feedback");
}
