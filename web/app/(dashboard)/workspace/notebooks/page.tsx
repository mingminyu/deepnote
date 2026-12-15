"use client";

import { NotebookPen } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function NotebooksPage() {
  return (
    <PermissionGate permission="menu:workspace.notebooks">
      <ModulePage
        title="笔记本"
        description="编写与运行数据分析笔记本"
        icon={NotebookPen}
      />
    </PermissionGate>
  );
}
