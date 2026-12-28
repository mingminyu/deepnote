"use client";

import { PermissionGate } from "@/components/permission-gate";
import { ReferenceManager } from "@/components/reference-manager";

export default function ReferencesPage() {
  return (
    <PermissionGate permission="menu:aiModels.references">
      <ReferenceManager />
    </PermissionGate>
  );
}
