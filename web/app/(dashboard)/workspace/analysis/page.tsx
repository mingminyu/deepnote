"use client";

import { PermissionGate } from "@/components/permission-gate";
import NotebookWorkspace from "@/components/notebook-workspace";

export default function AnalysisPage() {
  return (
    <PermissionGate permission="menu:workspace.analysis">
      {/* 抵消主内容区左右与底部留白，让工作区直接铺满主窗口 */}
      <div className="-mx-4 -mb-4 flex min-h-0 flex-1 flex-col">
        <NotebookWorkspace />
      </div>
    </PermissionGate>
  );
}
