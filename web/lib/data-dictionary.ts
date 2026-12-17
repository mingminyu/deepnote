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
  description: string;
  fields: DictionaryFieldPayload[];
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
} = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.database) query.set("database", params.database);
  const suffix = query.toString();
  return api<DictionaryTable[]>(
    `/api/data-dictionary/tables${suffix ? `?${suffix}` : ""}`
  );
}

export function listDictionaryDatabases() {
  return api<string[]>("/api/data-dictionary/databases");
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
