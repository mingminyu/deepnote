import { api, ApiError, API_BASE, getToken } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";

export function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface AnalysisDir {
  id: number;
  parentId: number;
  name: string;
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

export type CellLanguage = "python" | "sql" | "markdown";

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
  startedAt?: string;
  durationMs?: number;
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

/** 被共享用户可以申请的更高权限档位。 */
export type RequestablePermission = "edit" | "copy";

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
  };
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

export function createDir(name: string, parentId = 0) {
  return api<AnalysisDir>("/api/notebooks/dirs", {
    method: "POST",
    body: JSON.stringify({ name, parent_id: parentId }),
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
  const lines: string[] = [""];
  let row = 0;
  let col = 0;
  const ensureRow = () => {
    while (lines.length <= row) lines.push("");
  };
  const putChar = (ch: string) => {
    ensureRow();
    const line = lines[row];
    lines[row] = line.slice(0, col).padEnd(col, " ") + ch + line.slice(col + 1);
    col += 1;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\r") {
      col = 0;
      continue;
    }
    if (ch === "\n") {
      row += 1;
      col = 0;
      ensureRow();
      continue;
    }
    if (ch === "\b") {
      col = Math.max(0, col - 1);
      continue;
    }
    if (ch === "\u001b" && text[i + 1] === "[") {
      let j = i + 2;
      while (j < text.length && !/[A-Za-z@~]/.test(text[j])) j += 1;
      if (j >= text.length) break;
      const body = text.slice(i + 2, j);
      const final = text[j];
      const param = (fallback = 1) => {
        const match = body.match(/\d+/);
        return match ? Number(match[1]) : fallback;
      };
      ensureRow();
      if (final === "A") {
        row = Math.max(0, row - param());
        col = Math.min(col, lines[row].length);
      } else if (final === "B") {
        row += param();
        ensureRow();
      } else if (final === "C") {
        col += param();
      } else if (final === "D") {
        col = Math.max(0, col - param());
      } else if (final === "G") {
        col = Math.max(0, param(1) - 1);
      } else if (final === "K") {
        const mode = body.split(";").pop() ?? "0";
        if (mode === "2") {
          lines[row] = "";
        } else if (mode === "1") {
          lines[row] = " ".repeat(col);
        } else {
          lines[row] =
            lines[row].slice(0, col) +
            " ".repeat(Math.max(0, lines[row].length - col));
        }
      } else if (final === "J" && (body === "2" || body === "3")) {
        lines.length = 0;
        lines.push("");
        row = 0;
        col = 0;
      }
      // 其余 CSI 序列（颜色 m、光标显隐 ?25l/?25h 等）直接忽略。
      i = j;
      continue;
    }
    if (ch === "\u001b") continue;
    putChar(ch);
  }
  return lines.join("\n");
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
