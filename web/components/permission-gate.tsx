"use client";

import { ShieldOff } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useSession } from "@/lib/auth";

export function NoAccess() {
  return (
    <Card className="mx-auto mt-16 max-w-md">
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <ShieldOff className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="font-medium">无访问权限</div>
        <p className="text-sm text-muted-foreground">
          当前账号没有访问该页面的权限，请联系管理员开通。
        </p>
      </CardContent>
    </Card>
  );
}

export function PermissionGate({
  permission,
  children,
}: {
  permission: string;
  children: React.ReactNode;
}) {
  const { status, can } = useSession();
  if (status === "loading") {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
        加载中…
      </div>
    );
  }
  if (!can(permission)) return <NoAccess />;
  return <>{children}</>;
}
