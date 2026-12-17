"use client";

import { DataDictionaryManager } from "@/components/data-dictionary-manager";
import { PermissionGate } from "@/components/permission-gate";

export default function DataDictionaryPage() {
  return (
    <PermissionGate permission="menu:workspace.dictionary">
      <DataDictionaryManager />
    </PermissionGate>
  );
}
