"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BrainCircuit,
  ChevronRight,
  Database,
  FlaskConical,
  LayoutDashboard,
  NotebookPen,
  Boxes,
  ShieldCheck,
  SquareTerminal,
  UserCog,
  Users,
} from "lucide-react";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { normalizePath } from "@/lib/catalog";
import { cn } from "@/lib/utils";

export interface NavItem {
  key: string;
  title: string;
  icon?: string;
  path?: string;
  children?: NavItem[];
}

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  ChartNoAxesCombined: BarChart3,
  BrainCircuit,
  UserCog,
  NotebookPen,
  Database,
  SquareTerminal,
  BarChart3,
  FlaskConical,
  Boxes,
  Users,
  ShieldCheck,
};

export function NavMain({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const current = normalizePath(pathname);
  const { state, setOpen } = useSidebar();

  // Derived once: every place below uses the same flag so collapsed rendering is
  // driven by React state instead of relying on CSS group-data selectors.
  const collapsed = state === "collapsed";

  const activeParent = items.find((item) =>
    item.children?.some((child) => child.path === current)
  );
  const activeParentKey = activeParent?.key ?? null;

  // Accordion: at most one first-level menu is open (and highlighted) at a time.
  // Route changes always reveal that route's parent and close any other one.
  const [openKey, setOpenKey] = React.useState<string | null>(activeParentKey);

  React.useEffect(() => {
    setOpenKey(activeParentKey);
  }, [activeParentKey]);

  function toggle(item: NavItem) {
    if (!item.children?.length) return;
    if (collapsed) {
      // In icon mode, clicking a parent expands the sidebar and reveals its children.
      setOpen(true);
      setOpenKey(item.key);
      return;
    }
    // Clicking the already-open parent collapses it; clicking another one
    // replaces it, so there is never more than one expanded menu.
    setOpenKey((previous) => (previous === item.key ? null : item.key));
  }

  return (
    <SidebarMenu>
      {items.map((item) => {
        const Icon = item.icon ? ICONS[item.icon] ?? LayoutDashboard : undefined;
        const isOpen = openKey === item.key;
        const isActiveParent = activeParentKey === item.key;

        return (
          <SidebarMenuItem key={item.key}>
            <SidebarMenuButton
              type="button"
              isActive={isOpen}
              onClick={() => toggle(item)}
              title={collapsed ? item.title : undefined}
              aria-expanded={!collapsed && item.children?.length ? isOpen : undefined}
              className={cn(
                // Keep a fixed square hit area in icon mode so the glyph never
                // gets squeezed by the flex text/chevron that is no longer there.
                collapsed && "size-9 justify-center p-0",
                isOpen && "font-medium text-sidebar-foreground",
                isActiveParent && collapsed && "text-sidebar-primary"
              )}
            >
              {Icon ? <Icon className="size-4 shrink-0" /> : null}
              {!collapsed ? (
                <span className="min-w-0 flex-1 truncate text-left">
                  {item.title}
                </span>
              ) : null}
              {!collapsed && item.children?.length ? (
                <ChevronRight
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground transition-transform",
                    isOpen && "rotate-90"
                  )}
                />
              ) : null}
            </SidebarMenuButton>

            {!collapsed && isOpen && item.children?.length ? (
              <SidebarMenuSub>
                {item.children.map((child) => (
                  <SidebarMenuSubItem key={child.key}>
                    <SidebarMenuSubButton
                      asChild
                      isActive={child.path === current}
                    >
                      <Link href={child.path ?? "#"}>{child.title}</Link>
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                ))}
              </SidebarMenuSub>
            ) : null}
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}
