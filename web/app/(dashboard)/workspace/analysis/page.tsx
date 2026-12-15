"use client";

import { PermissionGate } from "@/components/permission-gate";
import NotebookWorkspace from "@/components/notebook-workspace";

export default function AnalysisPage() {
  return (
    <PermissionGate permission="menu:workspace.analysis">
      <NotebookWorkspace />
    </PermissionGate>
  );
}
