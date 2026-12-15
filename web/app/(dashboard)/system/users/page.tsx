"use client";

import { PermissionGate } from "@/components/permission-gate";
import { UsersTable } from "@/components/users-table";

export default function UsersPage() {
  return (
    <PermissionGate permission="menu:system.users">
      <UsersTable />
    </PermissionGate>
  );
}
