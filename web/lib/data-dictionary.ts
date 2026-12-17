import { api } from "@/lib/api";

export interface DictionaryField {
  id?: number;
  fieldName: string;
  fieldType: string;
  isPrimaryKey: boolean;
  isNullable: boolean;
  defaultValue: string;
  description: string;
  sortOrder?: number;
}

export interface DictionaryTable {
  id: number;
  databaseName: string;
  tableName: string;
  category: string;
  tableOwner: string;
  description: string;
  isPartition: boolean;
  latestPartition: string;
  earliestPartition: string;
  ownerName: string;
  fieldCount: number;
  createdAt: string;
  updatedAt: string;
  fields?: DictionaryField[];
}

export interface DictionaryCategory {
  id: number;
  name: string;
  sortOrder: number;
}

export interface DictionaryFieldPayload {
  field_name: string;
  field_type: string;
  is_primary_key: boolean;
  is_nullable: boolean;
  default_value: string;
  description: string;
}

export interface DictionaryTableInput {
  database_name: string;
  table_name: string;
  category: string;
  table_owner: string;
  description: string;
  is_partition: boolean;
  latest_partition: string;
  earliest_partition: string;
  fields: DictionaryFieldPayload[];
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
}

export function newDictionaryField(): DictionaryField {
  return {
    fieldName: "",
    fieldType: "",
    isPrimaryKey: false,
    isNullable: true,
    defaultValue: "",
    description: "",
  };
}

export function listDictionaryTables(params: {
  search?: string;
  database?: string;
  category?: string;
} = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.database) query.set("database", params.database);
  if (params.category) query.set("category", params.category);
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

export function deleteDictionaryTable(id: number) {
  return api<void>(`/api/data-dictionary/tables/${id}`, { method: "DELETE" });
}
