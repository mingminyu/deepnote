"use client";

import { ModelsManager } from "@/components/models-manager";
import { PermissionGate } from "@/components/permission-gate";

export default function ModelsPage() {
  return (
    <PermissionGate permission="menu:aiModels.models">
      <ModelsManager />
    </PermissionGate>
  );
}
