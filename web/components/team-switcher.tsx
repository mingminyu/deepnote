"use client";

import { ChevronDown } from "lucide-react";

import { BrandMark } from "@/components/brand-mark";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

export function TeamSwitcher() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className={cn(
                "data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground",
                collapsed && "justify-center px-0"
              )}
              title={collapsed ? "Deepnote · 个人工作区" : undefined}
            >
              <BrandMark tone="sidebar" className="size-6 shrink-0" />
              <span
                className={cn(
                  "grid flex-1 text-left leading-tight",
                  collapsed && "hidden"
                )}
              >
                <span className="truncate text-sm font-semibold">Deepnote</span>
                <span className="truncate text-[11px] text-sidebar-foreground/70">
                  个人工作区
                </span>
              </span>
              <ChevronDown className={cn("h-4 w-4 shrink-0", collapsed && "hidden")} />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="min-w-56"
            align="start"
            side="bottom"
            sideOffset={8}
            collisionPadding={8}
            avoidCollisions
          >
            <DropdownMenuLabel>工作区</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="justify-between">
              个人工作区 <span className="text-xs text-muted-foreground">当前</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => toast.info("演示环境暂仅支持个人工作区")}
            >
              团队工作区
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
