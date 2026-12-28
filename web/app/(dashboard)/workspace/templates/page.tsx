"use client";

import { NotebookTemplateManager } from "@/components/notebook-template-manager";
import { PermissionGate } from "@/components/permission-gate";

export default function TemplatesPage() {
  return (
    <PermissionGate permission="menu:workspace.templates">
      <NotebookTemplateManager />
    </PermissionGate>
  );
}
