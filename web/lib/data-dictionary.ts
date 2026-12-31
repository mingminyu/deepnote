import { api } from "@/lib/api";

export interface DictionaryField {
  id?: number;
  fieldName: string;
  fieldType: string;
  isPrimaryKey: boolean;
  isNullable: boolean;
  defaultValue: string;
  description: string;
  isRelated: boolean;
  remark: string;
  sortOrder?: number;
}

export interface DictionaryPartition {
  name: string;
  rowCount: number | null;
}

export interface DictionaryTable {
  id: number;
  databaseName: string;
  tableName: string;
  category: string;
  tableOwner: string;
  description: string;
  isPartition: boolean;
  partitionCount: number;
  latestPartition: string;
  earliestPartition: string;
  ownerName: string;
  fieldCount: number;
  defaultDataSourceId: number;
  isFavorite: boolean;
  isDeprecated: boolean;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
  fields?: DictionaryField[];
  partitions?: DictionaryPartition[];
  countError?: string;
}

export interface DictionaryCategory {
  id: number;
  name: string;
  sortOrder: number;
}

export const DICTIONARY_COMMENT_CATEGORIES = [
  "关联逻辑",
  "字段使用",
  "分区信息",
  "其他",
] as const;

export type DictionaryCommentCategory =
  (typeof DICTIONARY_COMMENT_CATEGORIES)[number];

/** 常用字段类型；DECIMAL 需自定义精度，故类型下拉另提供「自定义」入口。 */
export const DICTIONARY_FIELD_TYPES = [
  "STRING",
  "VARCHAR",
  "CHAR",
  "TINYINT",
  "SMALLINT",
  "INT",
  "BIGINT",
  "FLOAT",
  "DOUBLE",
  "BOOLEAN",
  "TIMESTAMP",
  "DATE",
  "BINARY",
] as const;

export interface DictionaryComment {
  id: number;
  tableId: number;
  userId: number;
  category: DictionaryCommentCategory;
  content: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface DictionaryFieldPayload {
  field_name: string;
  field_type: string;
  is_primary_key: boolean;
  is_nullable: boolean;
  default_value: string;
  description: string;
  is_related: boolean;
  remark: string;
}

export interface DictionaryTableInput {
  database_name: string;
  table_name: string;
  category: string;
  table_owner: string;
  description: string;
  is_partition: boolean;
  partition_count: number;
  latest_partition: string;
  earliest_partition: string;
  default_data_source_id: number;
  is_deprecated: boolean;
  fields: DictionaryFieldPayload[];
  partitions: { partition_name: string; row_count: number | null }[];
}

export interface DescribedField {
  field_name: string;
  field_type: string;
  description: string;
  is_partition: boolean;
}

export interface DescribeResult {
  ok: boolean;
  columns: string[];
  fields: DescribedField[];
  description: string;
  owner: string;
}

export interface ShowPartitionsResult {
  ok: boolean;
  isPartition: boolean;
  partitionCount: number;
  latestPartition: string;
  earliestPartition: string;
  partitions: DictionaryPartition[];
  partitionColumns: string[];
  countError: string;
}

export function newDictionaryField(): DictionaryField {
  return {
    fieldName: "",
    fieldType: "",
    isPrimaryKey: false,
    isNullable: true,
    defaultValue: "",
    description: "",
    isRelated: false,
    remark: "",
  };
}

export function listDictionaryTables(params: {
  search?: string;
  database?: string;
  category?: string;
  favorite?: boolean;
} = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.database) query.set("database", params.database);
  if (params.category) query.set("category", params.category);
  if (params.favorite) query.set("favorite", "true");
  const suffix = query.toString();
  return api<DictionaryTable[]>(
    `/api/data-dictionary/tables${suffix ? `?${suffix}` : ""}`
  );
}

export function listDictionaryDatabases() {
  return api<string[]>("/api/data-dictionary/databases");
}

export function listDictionaryCategories() {
  return api<DictionaryCategory[]>("/api/data-dictionary/categories");
}

export function createDictionaryCategory(input: {
  name: string;
  sort_order: number;
}) {
  return api<DictionaryCategory>("/api/data-dictionary/categories", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateDictionaryCategory(id: number, input: {
  name: string;
  sort_order: number;
}) {
  return api<DictionaryCategory>(`/api/data-dictionary/categories/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteDictionaryCategory(id: number) {
  return api<void>(`/api/data-dictionary/categories/${id}`, { method: "DELETE" });
}

export function describeDictionaryTable(input: {
  data_source_id: number;
  database_name: string;
  table_name: string;
}) {
  return api<DescribeResult>("/api/data-dictionary/describe", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function showDictionaryPartitions(input: {
  data_source_id: number;
  database_name: string;
  table_name: string;
}) {
  return api<ShowPartitionsResult>("/api/data-dictionary/show-partitions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getDictionaryTable(id: number) {
  return api<DictionaryTable>(`/api/data-dictionary/tables/${id}`);
}

export function createDictionaryTable(input: DictionaryTableInput) {
  return api<DictionaryTable>("/api/data-dictionary/tables", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateDictionaryTable(id: number, input: DictionaryTableInput) {
  return api<DictionaryTable>(`/api/data-dictionary/tables/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** 就地修改列表/表格中的单个表级字段。 */
export function patchDictionaryTable(
  id: number,
  patch: {
    category?: string;
    description?: string;
    table_owner?: string;
    is_deprecated?: boolean;
  }
) {
  return api<DictionaryTable>(`/api/data-dictionary/tables/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function toggleDictionaryFavorite(id: number) {
  return api<{ isFavorite: boolean }>(`/api/data-dictionary/tables/${id}/favorite`, {
    method: "POST",
  });
}

export function refreshDictionaryPartitions(id: number, data_source_id: number) {
  return api<DictionaryTable>(`/api/data-dictionary/tables/${id}/refresh-partitions`, {
    method: "POST",
    body: JSON.stringify({ data_source_id }),
  });
}

/** 从数仓重新读取整张库表（字段 / 分区 / 表说明 / 属主）并落库；字段按名称合并保留本地维护的属性。 */
export function fetchDictionaryTableInfo(id: number, data_source_id: number) {
  return api<DictionaryTable>(`/api/data-dictionary/tables/${id}/fetch-info`, {
    method: "POST",
    body: JSON.stringify({ data_source_id }),
  });
}

/** 一键把数仓库表导入数据字典（后端执行 DESCRIBE + SHOW PARTITIONS）；仅允许已配置的库。 */
export function importDictionaryTable(input: {
  data_source_id: number;
  database_name: string;
  table_name: string;
  category?: string;
}) {
  return api<DictionaryTable>(`/api/data-dictionary/tables/import`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** 数据字典可导入库白名单（SQL 单元右键「添加到数据字典」仅对这些库生效）；登录即可读。 */
export function listDictionaryDatabaseConfig() {
  return api<{ databases: string[] }>(`/api/data-dictionary/databases/config`);
}

/** 整体替换可导入库白名单（需 dataDictionary:edit）。 */
export function updateDictionaryDatabaseConfig(databases: string[]) {
  return api<{ databases: string[] }>(`/api/data-dictionary/databases/config`, {
    method: "PUT",
    body: JSON.stringify({ databases }),
  });
}

export interface DictionaryCompletionField {
  name: string;
  type: string;
  comment: string;
}

export interface DictionaryCompletionTable {
  database: string;
  table: string;
  qualified: string;
  category: string;
  description: string;
  /** 是否分区表（单分区 / 非分区表均为 false）。 */
  isPartition: boolean;
  partitionCount: number;
  fields: DictionaryCompletionField[];
}

/** 整体替换分类顺序（拖拽排序持久化），返回排序后的分类列表。 */
export function reorderDictionaryCategories(ids: number[]) {
  return api<DictionaryCategory[]>(`/api/data-dictionary/categories/reorder`, {
    method: "PUT",
    body: JSON.stringify({ ids }),
  });
}

/** SQL 自动补全元数据：全部字典表及字段（登录即可读；编辑器侧缓存 10 分钟）。 */
export function listDictionaryCompletion() {
  return api<{ tables: DictionaryCompletionTable[] }>(
    `/api/data-dictionary/completion`
  );
}

// --------------------------------------------------------------------------- //
// 字典元数据共享缓存：SQL 补全（notebook-code-editor）与 SQL 结果表头注释
// （sql-result-table）共用；10 分钟 TTL，失败 30 秒内不重试，调用方惰性触发。
// --------------------------------------------------------------------------- //
const COMPLETION_TTL_MS = 10 * 60 * 1000;
const COMPLETION_RETRY_MS = 30 * 1000;
const completionState: {
  tables: DictionaryCompletionTable[];
  fetchedAt: number;
  inflight: Promise<DictionaryCompletionTable[]> | null;
} = { tables: [], fetchedAt: 0, inflight: null };
let completionLastFailAt = 0;

/** 当前缓存的字典元数据快照（同步读取，可能为空数组）。 */
export function getDictionaryCompletionTables(): DictionaryCompletionTable[] {
  return completionState.tables;
}

/** 惰性加载字典元数据：缓存新鲜时直接返回，否则触发一次共享请求。 */
export function loadDictionaryCompletion(): Promise<DictionaryCompletionTable[]> {
  const now = Date.now();
  if (completionState.tables.length && now - completionState.fetchedAt < COMPLETION_TTL_MS) {
    return Promise.resolve(completionState.tables);
  }
  if (now - completionLastFailAt < COMPLETION_RETRY_MS) {
    return Promise.resolve(completionState.tables);
  }
  if (!completionState.inflight) {
    completionState.inflight = listDictionaryCompletion()
      .then((result) => {
        completionState.tables = result.tables ?? [];
        completionState.fetchedAt = Date.now();
        return completionState.tables;
      })
      .catch(() => {
        completionLastFailAt = Date.now();
        return completionState.tables;
      })
      .finally(() => {
        completionState.inflight = null;
      });
  }
  return completionState.inflight;
}

/** 去掉注释与字符串字面量后的 SQL 文本，用于关键字级解析。 */
function cleanSqlForParse(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:''|[^'])*'/g, "''");
}

/** 按 FROM / JOIN 提取 SQL 中的表引用（全限定名或裸表名，小写、去重、保序）。 */
export function extractSqlTableRefs(sql: string): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  const re = /\b(?:from|join)\s+([A-Za-z0-9_.]+|`[^`]+`)(?=[\s,;)]|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleanSqlForParse(sql)))) {
    const ref = match[1].replace(/`/g, "").toLowerCase();
    if (ref && !seen.has(ref)) {
      seen.add(ref);
      refs.push(ref);
    }
  }
  return refs;
}

/**
 * 解析 SQL 结果列的字段注释：按 FROM / JOIN 匹配已登记的字典表，
 * 列名（小写）→ 注释（首个命中表优先；无注释或未匹配的列不产出）。
 */
export function resolveSqlColumnComments(
  sql: string,
  tables: DictionaryCompletionTable[]
): Record<string, string> {
  const refs = extractSqlTableRefs(sql);
  if (!refs.length || !tables.length) return {};
  const matched: DictionaryCompletionTable[] = [];
  const seenTables = new Set<DictionaryCompletionTable>();
  for (const ref of refs) {
    for (const table of tables) {
      const qualified = table.qualified.toLowerCase();
      const bare = table.table.toLowerCase();
      if (
        (qualified === ref || bare === ref) &&
        !seenTables.has(table)
      ) {
        seenTables.add(table);
        matched.push(table);
      }
    }
  }
  const comments: Record<string, string> = {};
  for (const table of matched) {
    for (const field of table.fields) {
      const key = field.name.toLowerCase();
      const comment = field.comment?.trim();
      if (key && comment && !(key in comments)) {
        comments[key] = comment;
      }
    }
  }
  return comments;
}

export function deleteDictionaryTable(id: number) {
  return api<void>(`/api/data-dictionary/tables/${id}`, { method: "DELETE" });
}

export function updateDictionaryField(
  id: number,
  patch: {
    field_name?: string;
    field_type?: string;
    description?: string;
    remark?: string;
  }
) {
  return api<DictionaryField>(`/api/data-dictionary/fields/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function listDictionaryComments(tableId: number) {
  return api<DictionaryComment[]>(
    `/api/data-dictionary/tables/${tableId}/comments`
  );
}

export function createDictionaryComment(
  tableId: number,
  input: { category: DictionaryCommentCategory; content: string }
) {
  return api<DictionaryComment>(`/api/data-dictionary/tables/${tableId}/comments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateDictionaryComment(
  id: number,
  input: { category: DictionaryCommentCategory; content: string }
) {
  return api<DictionaryComment>(`/api/data-dictionary/comments/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteDictionaryComment(id: number) {
  return api<void>(`/api/data-dictionary/comments/${id}`, { method: "DELETE" });
}
