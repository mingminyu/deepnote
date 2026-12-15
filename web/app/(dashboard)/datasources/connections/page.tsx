"use client";

import { DataSourcesManager } from "@/components/data-sources-manager";
import { PermissionGate } from "@/components/permission-gate";

export default function DataSourcesPage() {
  return (
    <PermissionGate permission="menu:dataSources.connections">
      <DataSourcesManager />
    </PermissionGate>
  );
}
