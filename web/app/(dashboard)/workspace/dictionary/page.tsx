"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";

import { DataDictionaryDetail } from "@/components/data-dictionary-detail";
import { DataDictionaryManager } from "@/components/data-dictionary-manager";
import { PermissionGate } from "@/components/permission-gate";

function DataDictionaryContent() {
  const searchParams = useSearchParams();
  const isDetail = searchParams.has("table");

  return (
    <PermissionGate permission="menu:workspace.dictionary">
      {isDetail ? <DataDictionaryDetail /> : <DataDictionaryManager />}
    </PermissionGate>
  );
}

export default function DataDictionaryPage() {
  return (
    <React.Suspense fallback={null}>
      <DataDictionaryContent />
    </React.Suspense>
  );
}
