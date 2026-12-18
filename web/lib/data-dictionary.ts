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
