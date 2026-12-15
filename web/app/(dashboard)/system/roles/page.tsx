"use client";

import { PermissionGate } from "@/components/permission-gate";
import { RolesManager } from "@/components/roles-manager";

export default function RolesPage() {
  return (
    <PermissionGate permission="menu:system.roles">
      <RolesManager />
    </PermissionGate>
  );
}
