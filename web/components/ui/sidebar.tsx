"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { PanelLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const SIDEBAR_WIDTH = "16rem";
const SIDEBAR_WIDTH_ICON = "3.25rem";

// 主侧边栏可拖拽调宽：localStorage 持久化（deepnote.app.sidebarWidth），范围 200–400px。
const APP_SIDEBAR_STORAGE_KEY = "deepnote.app.sidebarWidth";
const APP_SIDEBAR_MIN = 200;
const APP_SIDEBAR_MAX = 400;
const APP_SIDEBAR_DEFAULT = 256;

function clampSidebarWidth(px: number): number {
  return Math.min(APP_SIDEBAR_MAX, Math.max(APP_SIDEBAR_MIN, Math.round(px)));
}

type SidebarContextValue = {
  state: "expanded" | "collapsed";
  open: boolean;
  setOpen: (value: boolean) => void;
  openMobile: boolean;
  setOpenMobile: (value: boolean) => void;
  isMobile: boolean;
  toggleSidebar: () => void;
  /** 主侧边栏当前宽度（px，展开态）；拖拽手柄调用 setSidebarWidth 调整并持久化。 */
  sidebarWidth: number;
  setSidebarWidth: (px: number) => void;
};

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) throw new Error("useSidebar must be used inside SidebarProvider");
  return context;
}

function SidebarProvider({
  defaultOpen = true,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & { defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [openMobile, setOpenMobile] = React.useState(false);
  const [isMobile, setIsMobile] = React.useState(false);
  // 初始用默认宽度渲染（静态导出预渲染一致），挂载后再读取 localStorage 应用用户上次宽度。
  const [sidebarWidth, setSidebarWidthState] = React.useState(APP_SIDEBAR_DEFAULT);

  React.useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // 应用上次保存的宽度（超范围时收敛到合法区间）。
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(APP_SIDEBAR_STORAGE_KEY);
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed)) setSidebarWidthState(clampSidebarWidth(parsed));
    } catch {
      // ignore
    }
  }, []);

  const setSidebarWidth = React.useCallback((px: number) => {
    const next = clampSidebarWidth(px);
    setSidebarWidthState(next);
    try {
      window.localStorage.setItem(APP_SIDEBAR_STORAGE_KEY, String(next));
    } catch {
      // ignore quota / privacy errors
    }
  }, []);

  const toggleSidebar = React.useCallback(() => {
    if (isMobile) setOpenMobile((value) => !value);
    else setOpen((value) => !value);
  }, [isMobile]);

  return (
    <SidebarContext.Provider
      value={{
        state: open ? "expanded" : "collapsed",
        open,
        setOpen,
        openMobile,
        setOpenMobile,
        isMobile,
        toggleSidebar,
        sidebarWidth,
        setSidebarWidth,
      }}
    >
      <div
        data-slot="sidebar-wrapper"
        data-state={open ? "expanded" : "collapsed"}
        className={cn("group/sidebar-wrapper flex h-svh w-full overflow-hidden", className)}
        style={
          {
            "--sidebar-width": `${sidebarWidth}px`,
            "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            ...style,
          } as React.CSSProperties
        }
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

function Sidebar({
  className,
  children,
  collapsible: _collapsible = "icon",
  ...props
}: React.ComponentProps<"aside"> & {
  collapsible?: "offcanvas" | "icon" | "none";
}) {
  void _collapsible;
  const { state, openMobile, setOpenMobile, isMobile, setSidebarWidth } = useSidebar();
  const asideRef = React.useRef<HTMLElement | null>(null);
  // 拖拽期间关闭 width 过渡（否则 200ms 缓动会让手柄拖动迟滞）。
  const [resizing, setResizing] = React.useState(false);

  /** 右缘手柄拖拽：以按下时侧栏实际宽度为基准，水平位移换算新宽度并持久化。 */
  function startResize(event: React.MouseEvent) {
    if (isMobile) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth =
      asideRef.current?.getBoundingClientRect().width ?? APP_SIDEBAR_DEFAULT;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (moveEvent: MouseEvent) => {
      setSidebarWidth(startWidth + moveEvent.clientX - startX);
    };
    const onUp = () => {
      setResizing(false);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  const aside = (
    <aside
      ref={asideRef}
      data-slot="sidebar"
      data-sidebar="sidebar"
      data-collapsible={state === "collapsed" ? "icon" : undefined}
      className={cn(
        "group/sidebar-wrapper relative flex shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground",
        !resizing && "transition-[width] duration-200 ease-linear",
        isMobile
          ? "fixed inset-y-0 left-0 z-50 w-[var(--sidebar-width)] shadow-xl"
          : state === "collapsed"
            ? "w-[var(--sidebar-width-icon)]"
            : "w-[var(--sidebar-width)]",
        className
      )}
      {...props}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      {/* 右缘拖拽手柄：仅桌面展开态显示；悬停 / 拖拽中高亮为 6px 翡翠条 */}
      {!isMobile && state === "expanded" && (
        <div
          data-sidebar="resize-handle"
          onMouseDown={startResize}
          title="拖拽调整宽度"
          className={`absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize select-none transition-colors hover:bg-emerald-300/60 ${
            resizing ? "bg-emerald-300/60" : ""
          }`}
        />
      )}
    </aside>
  );

  if (!isMobile) return aside;

  if (!openMobile) return null;

  return (
    <>
      <button
        aria-label="关闭菜单"
        className="fixed inset-0 z-40 bg-black/40"
        onClick={() => setOpenMobile(false)}
      />
      {aside}
    </>
  );
}

function SidebarTrigger({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleSidebar, setOpenMobile, isMobile } = useSidebar();
  return (
    <Button
      data-sidebar="trigger"
      variant="ghost"
      size="icon"
      className={cn("h-7 w-7", className)}
      onClick={(event) => {
        if (isMobile) setOpenMobile(true);
        onClick?.(event);
        if (!isMobile) toggleSidebar();
      }}
      {...props}
    >
      <PanelLeft />
      <span className="sr-only">切换侧边栏</span>
    </Button>
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      data-slot="sidebar-inset"
      className={cn(
        "bg-background relative flex h-svh w-full min-w-0 flex-1 flex-col overflow-hidden",
        className
      )}
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-sidebar="header"
      className={cn("flex flex-col gap-2 p-2", className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-sidebar="footer"
      className={cn("mt-auto flex flex-col gap-2 p-2", className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-sidebar="content"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden p-2",
        className
      )}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-sidebar="group"
      className={cn(
        "relative flex w-full min-w-0 flex-col p-2",
        // In icon mode the content area already has horizontal padding; keep
        // this layer padding-free so menu buttons fill the rail and center well.
        "group-data-[collapsible=icon]/sidebar-wrapper:px-0",
        className
      )}
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-sidebar="group-label"
      className={cn(
        "flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 outline-none",
        "group-data-[collapsible=icon]/sidebar-wrapper:hidden",
        className
      )}
      {...props}
    />
  );
}

function SidebarGroupContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-sidebar="group-content"
      className={cn("w-full text-sm", className)}
      {...props}
    />
  );
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-sidebar="menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
  );
}

const SidebarMenuButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<"button"> & {
    asChild?: boolean;
    isActive?: boolean;
    size?: "default" | "sm" | "lg";
  }
>(function SidebarMenuButton(
  {
    asChild = false,
    isActive = false,
    size = "default",
    className,
    children,
    ...props
  },
  ref
) {
  const Comp = asChild ? Slot : "button";
  const sizeClass =
    size === "sm" ? "h-7 text-xs" : size === "lg" ? "h-11 text-sm" : "h-9 text-sm";
  return (
    <Comp
      ref={ref}
      data-sidebar="menu-button"
      data-active={isActive}
      className={cn(
        "peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left outline-none transition-colors",
        "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        "data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-accent-foreground",
        sizeClass,
        className
      )}
      {...props}
    >
      {children}
    </Comp>
  );
});

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-sidebar="menu-sub"
      className={cn(
        "mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-l border-sidebar-border px-2.5 py-0.5",
        "group-data-[collapsible=icon]/sidebar-wrapper:hidden",
        className
      )}
      {...props}
    />
  );
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<"li">) {
  return <li className={cn("group/menu-sub-item relative", className)} {...props} />;
}

function SidebarMenuSubButton({
  asChild = false,
  isActive = false,
  size = "md",
  className,
  children,
  ...props
}: React.ComponentProps<"a"> & {
  asChild?: boolean;
  isActive?: boolean;
  size?: "sm" | "md";
}) {
  const Comp = asChild ? Slot : "a";
  return (
    <Comp
      data-sidebar="menu-sub-button"
      data-active={isActive}
      className={cn(
        "flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 text-sidebar-foreground outline-none",
        "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        "data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground",
        size === "sm" ? "text-xs" : "text-sm",
        className
      )}
      {...props}
    >
      {children}
    </Comp>
  );
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
};
