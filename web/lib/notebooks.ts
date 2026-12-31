import { api, ApiError, API_BASE, getToken } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";
import { normalizeAnsiText } from "@/lib/ansi-stream";

export function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface AnalysisDir {
  id: number;
  parentId: number;
  name: string;
  /** 项目描述（选填，≤500 字符），悬停项目名时展示，并参与侧栏搜索。 */
  description: string;
  sortOrder: number;
  archived: boolean;
  pinned: boolean;
}

/** 四档递进权限：阅读 < 编辑 < 复制 < 删除；所有者恒为最高档。 */
export type NotebookPermission = "read" | "edit" | "copy" | "delete";

export const PERMISSION_RANK: Record<NotebookPermission, number> = {
  read: 1,
  edit: 2,
  copy: 3,
  delete: 4,
};

export const PERMISSION_LABELS: Record<NotebookPermission, string> = {
  read: "可阅读",
  edit: "可编辑",
  copy: "可复制",
  delete: "可删除",
};

export interface NotebookMeta {
  id: number;
  dirId: number;
  name: string;
  kernel: string;
  sortOrder: number;
  updatedAt: string;
  permission?: NotebookPermission;
  ownerName?: string;
}

export interface CellComment {
  id: string;
  author: string;
  content: string;
  createdAt: string;
}

export type CellLanguage = "python" | "sql" | "markdown" | "media";

/** 媒体单元：自动按扩展名 / MIME 判断音频或视频，也可手动指定。 */
export type MediaKind = "auto" | "audio" | "video";

export interface MediaUploadResult {
  url: string;
  name: string;
  size: number;
  mime: string;
  kind: "audio" | "video";
}

export interface CellOutput {
  output_type: "stream" | "error" | "execute_result";
  name?: "stdout" | "stderr";
  text?: string;
  ename?: string;
  evalue?: string;
  traceback?: string;
}

export interface SqlResult {
  ok: boolean;
  columns: string[];
  rows: (string | number | boolean | null)[][];
  row_count: number;
  truncated: boolean;
  max_rows?: number;
  applied_limit?: number | null;
  elapsed_ms: number;
  finished_at: string;
  explain_ok: boolean;
  /** 请求了预检但语句非 SELECT / WITH（SHOW / DESCRIBE 等）而跳过；此时 explain_ok 为 false。 */
  explain_skipped?: boolean;
  retries: number;
  error: { stage: string; message: string } | null;
}

export interface NotebookCell {
  id: string;
  language: CellLanguage;
  source: string;
  explain: boolean;
  dataSourceId: number;
  /** 开启后 SQL 未写 LIMIT 时不再自动追加 LIMIT 500。 */
  unlimitedRows?: boolean;
  outputs: CellOutput[];
  executionCount: number | null;
  sqlResult?: SqlResult | null;
  comments: CellComment[];
  /** Python / SQL 单元高亮行号（点击行号切换，与 Zensical hl_lines 同款样式）。 */
  highlightLines?: number[];
  /** 单元标签，用于右侧「标签」面板筛选与快速跳转。 */
  tags?: string[];
  /** AI 生成的单元（含 AI 解读的 Markdown 单元、生成的 Python / SQL 单元），头部显示 AI 标识。 */
  aiGenerated?: boolean;
  /** AI 回合元信息：生成该单元的对话轮次（clientId）与注入的参考，用于单元内采纳反馈。 */
  aiRound?: {
    clientId: string;
    references: { id: number; title: string }[];
    feedback?: "adopted" | "rejected";
    /** Agentic 检索过程（Thought / Action / Observation 摘要），供「查看思考与决策」弹窗展示。 */
    steps?: {
      step: number;
      tool?: string;
      thought: string;
      query: string;
      found: string[];
    }[];
  } | null;
  /** 媒体单元：媒体元素类型（默认自动识别）。 */
  mediaKind?: MediaKind;
  /** 媒体单元：来源方式（本地上传 / 外部 URL）。 */
  mediaSource?: "upload" | "url";
  /** 媒体单元：原始文件名（本地上传时保存）。 */
  mediaName?: string;
  /** 媒体单元：文件字节数（本地上传时保存）。 */
  mediaSize?: number;
  startedAt?: string;
  durationMs?: number;
}

/** 截断长文本用于 AI 上下文，避免单元格输出过大撑爆请求。 */
function truncateForContext(text: string, maxChars: number): string {
  return text.length > maxChars
    ? `${text.slice(0, maxChars)}\n…（内容较长，已截断到前 ${maxChars} 字符）`
    : text;
}

/** 去掉终端 ANSI 颜色控制码，便于作为纯文本送入 AI 上下文。 */
function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
}

/** 把单元输出（Python 流/结果/报错、SQL 表格或报错）整理为纯文本。 */
export function formatCellOutput(cell: NotebookCell, maxChars = 12_000): string {
  const parts: string[] = [];
  for (const out of cell.outputs ?? []) {
    if (out.output_type === "stream" && out.text) {
      parts.push(stripAnsi(out.text));
    } else if (out.output_type === "execute_result" && out.text) {
      parts.push(stripAnsi(out.text));
    } else if (out.output_type === "error") {
      parts.push(`${out.ename ?? "Error"}: ${out.evalue ?? ""}`);
      if (out.traceback) parts.push(stripAnsi(out.traceback));
    }
  }
  if (cell.language === "sql" && cell.sqlResult) {
    const result = cell.sqlResult;
    if (!result.ok) {
      parts.push(
        `SQL 执行失败（${result.error?.stage ?? "unknown"}）：${
          result.error?.message ?? "未知错误"
        }`
      );
    } else {
      const header = result.columns.join("\t");
      const body = result.rows
        .slice(0, 50)
        .map((row) =>
          row.map((value) => (value === null ? "NULL" : String(value))).join("\t")
        )
        .join("\n");
      parts.push([header, body].filter(Boolean).join("\n") || "查询成功，无返回列");
      if (result.rows.length > 50) {
        parts.push(`…（共 ${result.row_count} 行，仅展示前 50 行）`);
      } else if (result.truncated) {
        parts.push(`…（结果已截断，共 ${result.row_count} 行）`);
      }
    }
  }
  if (cell.language === "media") {
    const target = cell.mediaName || cell.source.trim();
    return truncateForContext(
      target ? `媒体单元（${resolveMediaKind(cell) === "audio" ? "音频" : "视频"}）：${target}` : "（未设置媒体）",
      maxChars
    );
  }
  const joined = parts.join("\n").trim();
  return joined ? truncateForContext(joined, maxChars) : "（无输出）";
}

/** 单元引用（点击单元 AI 图标后在输入框生成的上下文芯片）。 */
export interface CellReference {
  cellId: string;
  label: string;
  language: CellLanguage;
  input: string;
  output: string;
}

export function buildCellReference(
  cell: NotebookCell,
  index: number
): CellReference {
  const languageLabel =
    cell.language === "python"
      ? "Python"
      : cell.language === "sql"
        ? "SQL"
        : cell.language === "media"
          ? "媒体"
          : "Markdown";
  return {
    cellId: cell.id,
    label: `单元 ${index} · ${languageLabel}`,
    language: cell.language,
    input: truncateForContext(cell.source.trim() || "（空）", 12_000),
    output: formatCellOutput(cell),
  };
}

/** 兼容旧版 lineAnnotations 数据，统一取出高亮行号。 */
export function getHighlightLines(cell: NotebookCell): number[] {
  const legacy = (
    cell as NotebookCell & {
      lineAnnotations?: Array<{ line?: number } | number>;
    }
  ).lineAnnotations;
  const raw = cell.highlightLines ?? legacy;
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((item) => (typeof item === "number" ? item : item?.line))
        .filter((line): line is number => typeof line === "number" && line > 0)
    )
  ).sort((a, b) => a - b);
}

/** 笔记内容宽度档位。 */
export type NotebookWidthMode = "default" | "wide" | "full";

/** 笔记编辑器与输出区的预设字号档位（像素）。 */
export const NOTEBOOK_FONT_SIZES = [12, 13, 14, 16, 18, 20] as const;
export type NotebookFontSize = (typeof NOTEBOOK_FONT_SIZES)[number];
export const DEFAULT_NOTEBOOK_FONT_SIZE: NotebookFontSize = 13;

export interface NotebookDetail {
  id: number;
  dirId: number;
  name: string;
  kernel: string;
  widthMode: NotebookWidthMode;
  defaultDataSourceId: number;
  fontSize: NotebookFontSize;
  cells: NotebookCell[];
  createdAt: string;
  updatedAt: string;
  permission?: NotebookPermission;
  isOwner?: boolean;
  ownerName?: string;
}

export interface TreePayload {
  dirs: AnalysisDir[];
  notebooks: NotebookMeta[];
}

export interface NotebookShareableUser {
  id: number;
  username: string;
  name: string;
  department: string;
}

export interface NotebookShare {
  userId: number;
  username: string;
  name: string;
  department: string;
  permission: NotebookPermission;
  createdAt: string;
  updatedAt: string;
}

export interface SharedNotebook extends NotebookMeta {
  ownerName: string;
  permission: NotebookPermission;
}

/** 用户可以向所有者申请的权限档位（含无权限时申请阅读）。 */
export type RequestablePermission = "read" | "edit" | "copy";

export interface PermissionRequest {
  id: number;
  notebookId: number;
  userId: number;
  username: string;
  name: string;
  department: string;
  permission: RequestablePermission;
  message: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  resolvedAt: string | null;
}

export interface TrashDir {
  id: number;
  parentId: number;
  name: string;
  deletedAt: string;
}

export interface TrashNotebook {
  id: number;
  dirId: number;
  name: string;
  deletedAt: string;
}

export interface TrashPayload {
  dirs: TrashDir[];
  notebooks: TrashNotebook[];
}

export interface KernelOption {
  id: string;
  name: string;
  path: string;
  isDefault: string;
}

export interface NotebookVersion {
  version: number;
  label: string;
  isAuto: boolean;
  createdAt: string;
}

export interface NotebookSavePayload {
  name: string;
  kernel: string;
  cells: NotebookCell[];
  width_mode?: NotebookWidthMode;
  default_data_source_id?: number;
  font_size?: NotebookFontSize;
}

export interface PythonRunResult {
  ok: boolean;
  execution_count: number;
  outputs: CellOutput[];
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
}

export function newCell(language: CellLanguage = "python"): NotebookCell {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    language,
    source: "",
    explain: true,
    dataSourceId: 0,
    unlimitedRows: false,
    outputs: [],
    executionCount: null,
    sqlResult: null,
    comments: [],
    highlightLines: [],
    tags: [],
    ...(language === "media" ? { mediaKind: "auto" as MediaKind } : {}),
  };
}

/** 媒体文件扩展名 → 音频 / 视频。 */
export const MEDIA_EXTENSION_KIND: Record<string, "audio" | "video"> = {
  ".mp3": "audio",
  ".wav": "audio",
  ".ogg": "audio",
  ".weba": "audio",
  ".m4a": "audio",
  ".aac": "audio",
  ".flac": "audio",
  ".opus": "audio",
  ".mp4": "video",
  ".webm": "video",
  ".ogv": "video",
  ".mov": "video",
  ".m4v": "video",
};

export const MEDIA_ACCEPT =
  "audio/*,video/*,.mp3,.wav,.ogg,.weba,.m4a,.aac,.flac,.opus,.mp4,.webm,.ogv,.mov,.m4v";

const UPLOAD_MEDIA_URL_RE =
  /^\/api\/notebooks\/media\/[a-f0-9]{32}\.(mp3|wav|ogg|weba|m4a|aac|flac|opus|mp4|webm|ogv|mov|m4v)$/i;

/** 校验媒体地址协议，只允许本地上传资源、http(s) 与 data:audio/video。 */
export function isAllowedMediaUrl(value: string): boolean {
  const url = value.trim();
  if (UPLOAD_MEDIA_URL_RE.test(url)) return true;
  if (/^data:(audio|video)\/[a-z0-9.+-]+;base64,/i.test(url)) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** 根据来源与文件名推断音频 / 视频；无法判断时按视频渲染（video 也能播放音频）。 */
export function detectMediaKindFromUrl(url: string): "audio" | "video" | null {
  const clean = url.trim().split(/[?#]/, 1)[0].toLowerCase();
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return null;
  return MEDIA_EXTENSION_KIND[clean.slice(dot)] ?? null;
}

export function resolveMediaKind(cell: NotebookCell): "audio" | "video" {
  if (cell.mediaKind === "audio" || cell.mediaKind === "video") return cell.mediaKind;
  return detectMediaKindFromUrl(cell.source) ?? "video";
}

/** 浏览器 <audio>/<video> 无法设置 Authorization 头，播放本地资源时附加当前 token。 */
export function mediaPlaybackUrl(source: string): string {
  const url = source.trim();
  if (!UPLOAD_MEDIA_URL_RE.test(url)) return url;
  const token = getToken();
  if (!token) return url;
  return `${url}?token=${encodeURIComponent(token)}`;
}

export function formatMediaSize(size?: number): string {
  if (size == null || Number.isNaN(size)) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** 上传本地音频 / 视频文件，返回可直接存入 cell.source 的媒体地址。 */
export function uploadNotebookMedia(notebookId: number, file: File) {
  const form = new FormData();
  form.append("file", file);
  return api<MediaUploadResult>(`/api/notebooks/${notebookId}/media`, {
    method: "POST",
    body: form,
  });
}

/** 汇总笔记内所有单元标签及出现次数（按使用频次降序、名称升序）。 */
export function collectCellTags(
  cells: NotebookCell[]
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const cell of cells) {
    for (const tag of new Set(cell.tags ?? [])) {
      const name = tag.trim();
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

export function getTree() {
  return api<TreePayload>("/api/notebooks/tree");
}

export function getSharedNotebooks() {
  return api<SharedNotebook[]>("/api/notebooks/shared");
}

export function getNotebook(id: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}`);
}

export function saveNotebook(id: number, payload: NotebookSavePayload) {
  return api<NotebookDetail>(`/api/notebooks/${id}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function createDir(name: string, parentId = 0, description = "") {
  return api<AnalysisDir>("/api/notebooks/dirs", {
    method: "POST",
    body: JSON.stringify({ name, parent_id: parentId, description }),
  });
}

export function updateDir(id: number, name: string, parentId: number) {
  return api<AnalysisDir>(`/api/notebooks/dirs/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name, parent_id: parentId }),
  });
}

export function deleteDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}`, { method: "DELETE" });
}

export function archiveDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/archive`, { method: "POST" });
}

export function unarchiveDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/unarchive`, { method: "POST" });
}

export function pinDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/pin`, { method: "POST" });
}

export function unpinDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/unpin`, { method: "POST" });
}

export function createNotebook(dirId = 0, name = "未命名笔记") {
  return api<NotebookDetail>("/api/notebooks", {
    method: "POST",
    body: JSON.stringify({ dir_id: dirId, name }),
  });
}

export function deleteNotebook(id: number) {
  return api<void>(`/api/notebooks/${id}`, { method: "DELETE" });
}

export function duplicateNotebook(id: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}/duplicate`, { method: "POST" });
}

export function getTrash() {
  return api<TrashPayload>("/api/notebooks/trash");
}

export function restoreNotebook(id: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}/restore`, { method: "POST" });
}

export function restoreDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/restore`, { method: "POST" });
}

export function purgeNotebook(id: number) {
  return api<void>(`/api/notebooks/${id}/purge`, { method: "DELETE" });
}

export function purgeDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/purge`, { method: "DELETE" });
}

export function emptyTrash() {
  return api<void>("/api/notebooks/trash", { method: "DELETE" });
}

export function moveNotebook(id: number, dirId: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}/move`, {
    method: "POST",
    body: JSON.stringify({ dir_id: dirId }),
  });
}

export function getKernels() {
  return api<KernelOption[]>("/api/notebooks/kernels");
}

export function getSqlDataSources() {
  return api<DataSourceOption[]>("/api/data-sources/options").then((list) =>
    list.filter((item) => item.type === "impala" || item.type === "hive")
  );
}

export function runPython(notebookId: number, code: string, signal?: AbortSignal) {
  return api<PythonRunResult>("/api/notebooks/execute/python", {
    method: "POST",
    body: JSON.stringify({ notebook_id: notebookId, code }),
    signal,
  });
}

/** 按终端语义解析 \r 与 ANSI 控制序列，使 tqdm / rich 进度条在输出区原地刷新。 */
export function normalizeStreamText(text: string): string {
  return normalizeAnsiText(text);
}

/** 流式执行 Python 单元：逐块回调 stdout/stderr，最后返回执行结果。 */
export async function runPythonStream(
  notebookId: number,
  code: string,
  onStream: (name: "stdout" | "stderr", text: string) => void,
  signal?: AbortSignal
): Promise<PythonRunResult> {
  const headers = new Headers({ "Content-Type": "application/json" });
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/notebooks/execute/python/stream`, {
      method: "POST",
      headers,
      body: JSON.stringify({ notebook_id: notebookId, code }),
      signal,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("无法连接后端服务，请确认 FastAPI 已启动", 0);
  }
  if (!response.ok) {
    let detail = `请求失败 (${response.status})`;
    try {
      const body = await response.json();
      if (body?.detail) detail = body.detail;
    } catch {
      // keep the generic message
    }
    throw new ApiError(detail, response.status);
  }
  if (!response.body) return runPython(notebookId, code, signal);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: PythonRunResult | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const frame = JSON.parse(line);
      if (frame.type === "stream") {
        onStream(
          frame.name === "stderr" ? "stderr" : "stdout",
          String(frame.text ?? "")
        );
      } else if (frame.type === "result") {
        if (frame.detail) throw new ApiError(String(frame.detail), 400);
        result = frame as PythonRunResult;
      }
    }
  }
  if (!result) throw new ApiError("内核未返回结果", 500);
  return result;
}

export interface PythonCompletionItem {
  label: string;
  kind: string;
  detail?: string;
  sortText?: string;
}

export interface PythonCompletionPayload {
  completions: PythonCompletionItem[];
  start: number;
  end: number;
  engine: string;
}

/** 从常驻 Python 内核获取 Jupyter 式补全（运行时变量 + IPython/Jedi）。 */
export function completePython(
  notebookId: number,
  code: string,
  cursor: number,
  signal?: AbortSignal
) {
  return api<PythonCompletionPayload>("/api/notebooks/complete/python", {
    method: "POST",
    body: JSON.stringify({ notebook_id: notebookId, code, cursor }),
    signal,
  });
}

/** 中断指定笔记正在运行的 Python 单元（内核保持会话，变量不丢失）。 */
export function interruptPython(notebookId: number) {
  return api<{ interrupted: boolean }>(
    `/api/notebooks/${notebookId}/interrupt`,
    { method: "POST" }
  );
}

/** 重启指定笔记的 Python 内核（清空会话变量，下次运行时重新拉起内核）。 */
export function restartPython(notebookId: number) {
  return api<{ restarted: boolean }>(
    `/api/notebooks/${notebookId}/restart`,
    { method: "POST" }
  );
}

export function runSql(
  dataSourceId: number,
  sql: string,
  explain: boolean,
  unlimitedRows: boolean,
  signal?: AbortSignal
) {
  return api<SqlResult>("/api/notebooks/execute/sql", {
    method: "POST",
    body: JSON.stringify({
      data_source_id: dataSourceId,
      sql,
      explain,
      max_retries: 3,
      unlimited_rows: unlimitedRows,
    }),
    signal,
  });
}

export function getVersions(notebookId: number) {
  return api<NotebookVersion[]>(`/api/notebooks/${notebookId}/versions`);
}

export function createVersion(notebookId: number, label = "") {
  return api<{ version: number; createdAt: string }>(
    `/api/notebooks/${notebookId}/versions`,
    { method: "POST", body: JSON.stringify({ label }) }
  );
}

export function restoreVersion(notebookId: number, version: number) {
  return api<NotebookDetail>(`/api/notebooks/${notebookId}/versions/${version}/restore`, {
    method: "POST",
  });
}

export function deleteVersion(notebookId: number, version: number) {
  return api<void>(`/api/notebooks/${notebookId}/versions/${version}`, {
    method: "DELETE",
  });
}

export function getShareableUsers() {
  return api<NotebookShareableUser[]>("/api/notebooks/shareable-users");
}

/** 被共享用户向所有者申请更高权限。 */
export function requestNotebookPermission(
  notebookId: number,
  permission: RequestablePermission,
  message = ""
) {
  return api<PermissionRequest>(`/api/notebooks/${notebookId}/permission-requests`, {
    method: "POST",
    body: JSON.stringify({ permission, message }),
  });
}

/** 所有者查看笔记的待处理权限申请。 */
export function getPermissionRequests(notebookId: number) {
  return api<PermissionRequest[]>(`/api/notebooks/${notebookId}/permission-requests`);
}

export function approvePermissionRequest(notebookId: number, requestId: number) {
  return api<PermissionRequest[]>(
    `/api/notebooks/${notebookId}/permission-requests/${requestId}/approve`,
    { method: "POST" }
  );
}

export function rejectPermissionRequest(notebookId: number, requestId: number) {
  return api<PermissionRequest[]>(
    `/api/notebooks/${notebookId}/permission-requests/${requestId}/reject`,
    { method: "POST" }
  );
}

export function getShares(notebookId: number) {
  return api<NotebookShare[]>(`/api/notebooks/${notebookId}/shares`);
}

export function updateShares(
  notebookId: number,
  shares: { userId: number; permission: NotebookPermission }[]
) {
  return api<NotebookShare[]>(`/api/notebooks/${notebookId}/shares`, {
    method: "PUT",
    body: JSON.stringify({
      shares: shares.map((item) => ({
        user_id: item.userId,
        permission: item.permission,
      })),
    }),
  });
}

export function addNotebookComment(
  notebookId: number,
  cellId: string,
  content: string
) {
  return api<CellComment>(`/api/notebooks/${notebookId}/comments`, {
    method: "POST",
    body: JSON.stringify({ cell_id: cellId, content }),
  });
}

export function updateNotebookComment(
  notebookId: number,
  cellId: string,
  commentId: string,
  content: string
) {
  return api<CellComment>(`/api/notebooks/${notebookId}/comments`, {
    method: "POST",
    body: JSON.stringify({ cell_id: cellId, comment_id: commentId, content }),
  });
}

export function deleteNotebookComment(
  notebookId: number,
  cellId: string,
  commentId: string
) {
  return api<void>(`/api/notebooks/${notebookId}/comments`, {
    method: "DELETE",
    body: JSON.stringify({ cell_id: cellId, comment_id: commentId }),
  });
}
