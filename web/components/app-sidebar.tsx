"use client";

import * as React from "react";

import { NavMain, type NavItem } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import { TeamSwitcher } from "@/components/team-switcher";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
} from "@/components/ui/sidebar";
import { catalog } from "@/lib/catalog";
import { useSession } from "@/lib/auth";

export function AppSidebar() {
  const { can } = useSession();

  const items = React.useMemo<NavItem[]>(() => {
    return catalog.menus
      .map((menu) => {
        const children = (menu.children ?? [])
          .filter((child) => can(`menu:${child.key}`))
          .map((child) => ({ key: child.key, title: child.title, path: child.path }));
        const parentAllowed = can(`menu:${menu.key}`);
        if (!parentAllowed && children.length === 0) return null;
        return {
          key: menu.key,
          title: menu.title,
          icon: menu.icon,
          children,
        } as NavItem;
      })
      .filter((item): item is NavItem => item !== null);
  }, [can]);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <TeamSwitcher />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>工作区</SidebarGroupLabel>
          <SidebarGroupContent>
            <NavMain items={items} />
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
    </Sidebar>
  );
}
