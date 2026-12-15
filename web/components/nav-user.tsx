"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  ChevronsUpDown,
  CreditCard,
  LogOut,
  Settings2,
  UserRound,
} from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { signOutAndRedirect, useSession } from "@/lib/auth";
import { cn } from "@/lib/utils";

const MENU_WIDTH = 256;
const MENU_GAP = 8;

/**
 * Footer user block, styled like the shadcn "nav-user" card:
 * avatar + name + email + up/down chevron trigger, with a popover card above it.
 *
 * The popover is positioned manually via Portal + fixed coordinates instead of
 * Radix's floating logic. Radix computed an off-screen transform (translate Y
 * -200%) for a trigger anchored at the very bottom of the viewport, which made
 * the logout item unreachable. Manual positioning keeps it on-screen and
 * clickable in both expanded and collapsed sidebar states.
 */
export function NavUser() {
  const { state } = useSidebar();
  const { data } = useSession();
  const collapsed = state === "collapsed";
  const user = data.user;

  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [pos, setPos] = React.useState<{ left: number; top: number } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => setMounted(true), []);

  const placeMenu = React.useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const rect = trigger.getBoundingClientRect();
    const height = menu.offsetHeight;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    // Prefer opening above the trigger; fall back below when there is no room.
    let top = rect.top - height - MENU_GAP;
    if (top < MENU_GAP) {
      top = rect.bottom + MENU_GAP;
      if (top + height > viewportH - MENU_GAP) {
        top = Math.max(MENU_GAP, viewportH - height - MENU_GAP);
      }
    }

    // Keep the menu horizontally within the viewport.
    let left = rect.left;
    if (left + MENU_WIDTH > viewportW - MENU_GAP) {
      left = viewportW - MENU_WIDTH - MENU_GAP;
    }
    if (left < MENU_GAP) left = MENU_GAP;

    setPos({ left, top });
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return;
    placeMenu();
  }, [open, placeMenu]);

  React.useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", placeMenu);
    window.addEventListener("scroll", placeMenu, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", placeMenu, true);
    };
  }, [open, placeMenu]);

  if (!user) return null;

  const email = `@${user.username}`;
  const initial = user.name.slice(0, 1);

  const avatar = (
    <Avatar className={cn("shrink-0 rounded-lg", collapsed ? "size-8" : "size-8")}>
      <AvatarFallback className="rounded-lg bg-gradient-to-br from-emerald-400 to-teal-600 text-xs font-semibold text-white">
        {initial}
      </AvatarFallback>
    </Avatar>
  );

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      style={{
        position: "fixed",
        width: MENU_WIDTH,
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        opacity: pos ? 1 : 0,
      }}
      className="z-50 overflow-hidden rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
    >
      {/* User header */}
      <div className="flex items-center gap-2.5 px-2 py-2">
        <Avatar className="size-9 shrink-0 rounded-lg">
          <AvatarFallback className="rounded-lg bg-gradient-to-br from-emerald-400 to-teal-600 text-sm font-semibold text-white">
            {initial}
          </AvatarFallback>
        </Avatar>
        <div className="grid min-w-0 flex-1 leading-tight">
          <span className="truncate text-sm font-medium">{user.name}</span>
          <span className="truncate text-xs text-muted-foreground">{email}</span>
        </div>
      </div>

      <div className="my-1 h-px bg-border" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setOpen(false);
          window.location.assign("/system/users/");
        }}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <UserRound className="size-4 shrink-0 text-muted-foreground" />
        账户设置
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setOpen(false);
          window.location.assign("/system/roles/");
        }}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <Settings2 className="size-4 shrink-0 text-muted-foreground" />
        角色权限
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => setOpen(false)}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <CreditCard className="size-4 shrink-0 text-muted-foreground" />
        订阅与账单
      </button>

      <div className="my-1 h-px bg-border" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          setOpen(false);
          void signOutAndRedirect();
        }}
        className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm text-destructive outline-none transition-colors hover:bg-destructive/10"
      >
        <LogOut className="size-4 shrink-0" />
        退出登录
      </button>
    </div>
  );

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          ref={triggerRef}
          size="lg"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className={cn(
            "min-w-0",
            collapsed && "size-9 justify-center p-0",
            open && "bg-sidebar-accent text-sidebar-accent-foreground"
          )}
          title={collapsed ? `${user.name} · ${user.role_name}` : undefined}
        >
          {avatar}
          {!collapsed ? (
            <>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{user.name}</span>
                <span className="truncate text-[11px] text-sidebar-foreground/70">
                  {email}
                </span>
              </span>
              <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
            </>
          ) : null}
        </SidebarMenuButton>
      </SidebarMenuItem>

      {open && mounted && typeof document !== "undefined"
        ? createPortal(menu, document.body)
        : null}
    </SidebarMenu>
  );
}
