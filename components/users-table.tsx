"use client";

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Ellipsis,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PasswordDialog } from "@/components/password-dialog";
import { UserDialog, type RoleOption, type UserRow } from "@/components/user-dialog";
import { UserPermissionsDialog } from "@/components/user-permissions-dialog";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/auth";

type UsersResponse = { items: UserRow[]; total: number };

export function UsersTable() {
  const { can } = useSession();
  const canCreate = can("action:users:create");
  const canEdit = can("action:users:edit");
  const canDelete = can("action:users:delete");
  const canExport = can("action:users:export");

  const [rows, setRows] = React.useState<UserRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "created_at", desc: true },
  ]);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});

  const [roles, setRoles] = React.useState<RoleOption[]>([]);
  const [formUser, setFormUser] = React.useState<UserRow | null | undefined>(undefined);
  const [permissionUserId, setPermissionUserId] = React.useState<number | null>(null);
  const [permissionUserName, setPermissionUserName] = React.useState("");
  const [passwordUser, setPasswordUser] = React.useState<UserRow | null>(null);
  const [deleteUsers, setDeleteUsers] = React.useState<UserRow[] | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const reload = React.useCallback(() => setReloadKey((value) => value + 1), []);

  React.useEffect(() => {
    api<RoleOption[]>("/api/roles")
      .then(setRoles)
      .catch((error) =>
        toast.error(error instanceof ApiError ? error.message : "加载角色失败")
      );
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    const sort = sorting[0]?.id ?? "created_at";
    const order = sorting[0]?.desc ? "desc" : "asc";
    const query = new URLSearchParams({
      search: debouncedSearch,
      status,
      sort,
      order,
      page: String(page),
      page_size: String(pageSize),
    });
    api<UsersResponse>(`/api/users?${query.toString()}`)
      .then((result) => {
        if (!active) return;
        setRows(result.items);
        setTotal(result.total);
        setRowSelection({});
      })
      .catch((error) => {
        if (active) toast.error(error instanceof ApiError ? error.message : "加载用户失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedSearch, status, sorting, page, pageSize, reloadKey]);

  const columns = React.useMemo<ColumnDef<UserRow>[]>(
    () => [
      {
        id: "select",
        enableSorting: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected()
                ? true
                : table.getIsSomePageRowsSelected()
                  ? "indeterminate"
                  : false
            }
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(value === true)
            }
            aria-label="选择本页全部"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(value === true)}
            aria-label="选择该行"
          />
        ),
      },
      {
        accessorKey: "name",
        header: "用户",
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <Avatar className="h-9 w-9 rounded-lg">
              <AvatarFallback className="rounded-lg bg-secondary text-xs font-semibold text-secondary-foreground">
                {row.original.name.slice(0, 1)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{row.original.name}</div>
              <div className="truncate text-xs text-muted-foreground">
                @{row.original.username}
              </div>
            </div>
          </div>
        ),
      },
      {
        accessorKey: "department",
        header: "部门",
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {row.original.department || "—"}
          </span>
        ),
      },
      {
        accessorKey: "role_name",
        header: "角色",
        enableSorting: false,
        cell: ({ row }) => (
          <Badge
            variant={row.original.role_code === "admin" ? "default" : "secondary"}
            className="font-normal"
          >
            {row.original.role_name}
          </Badge>
        ),
      },
      {
        accessorKey: "is_active",
        header: "状态",
        enableSorting: false,
        cell: ({ row }) => (
          <Badge
            variant={row.original.is_active ? "success" : "outline"}
            className="font-normal"
          >
            <span
              className={`mr-1.5 h-1.5 w-1.5 rounded-full ${
                row.original.is_active ? "bg-emerald-500" : "bg-neutral-400"
              }`}
            />
            {row.original.is_active ? "启用" : "停用"}
          </Badge>
        ),
      },
      {
        accessorKey: "created_at",
        header: ({ column }) => {
          const direction = column.getIsSorted();
          return (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-3 h-8 text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={column.getToggleSortingHandler()}
            >
              创建时间
              {direction === "asc" ? (
                <ArrowUp className="h-3.5 w-3.5" />
              ) : direction === "desc" ? (
                <ArrowDown className="h-3.5 w-3.5" />
              ) : (
                <ArrowUpDown className="h-3.5 w-3.5" />
              )}
            </Button>
          );
        },
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground">
            {row.original.created_at.replace("T", " ")}
          </span>
        ),
      },
      {
        id: "actions",
        header: "操作",
        enableSorting: false,
        cell: ({ row }) => {
          const target = row.original;
          const actions: React.ReactNode[] = [];
          if (canEdit) {
            actions.push(
              <DropdownMenuItem key="edit" onSelect={() => setFormUser(target)}>
                <Pencil /> 编辑
              </DropdownMenuItem>,
              <DropdownMenuItem
                key="permissions"
                onSelect={() => {
                  setPermissionUserId(target.id);
                  setPermissionUserName(target.name);
                }}
              >
                <ShieldCheck /> 权限管理
              </DropdownMenuItem>
            );
          }
          if (target.canViewPassword) {
            actions.push(
              <DropdownMenuItem key="password" onSelect={() => setPasswordUser(target)}>
                <KeyRound /> 查看原始密码
              </DropdownMenuItem>
            );
          }
          if (canDelete) {
            actions.push(
              <DropdownMenuSeparator key="separator" />,
              <DropdownMenuItem
                key="delete"
                className="text-destructive focus:text-destructive"
                onSelect={() => setDeleteUsers([target])}
              >
                <Trash2 /> 删除
              </DropdownMenuItem>
            );
          }
          if (actions.length === 0) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8">
                  <Ellipsis className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuLabel>用户操作</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {actions}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [canEdit, canDelete]
  );

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, rowSelection },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    getRowId: (row) => String(row.id),
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    enableSortingRemoval: false,
  });

  const selectedIds = Object.keys(rowSelection).filter((key) => rowSelection[key]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function exportCsv() {
    const header = ["账号", "姓名", "部门", "角色", "状态", "创建时间"];
    const lines = rows.map((row) =>
      [
        row.username,
        row.name,
        row.department,
        row.role_name,
        row.is_active ? "启用" : "停用",
        row.created_at.replace("T", " "),
      ]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(",")
    );
    const blob = new Blob([`\uFEFF${header.join(",")}\n${lines.join("\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "users.csv";
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("已导出当前页数据");
  }

  async function confirmDelete() {
    if (!deleteUsers) return;
    setDeleting(true);
    try {
      await Promise.all(
        deleteUsers.map((target) =>
          api(`/api/users/${target.id}`, { method: "DELETE" })
        )
      );
      toast.success(`已删除 ${deleteUsers.length} 个用户`);
      setDeleteUsers(null);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">用户管理</h1>
          <p className="text-sm text-muted-foreground">
            管理账号、角色状态与菜单操作权限
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canExport ? (
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="h-4 w-4" /> 导出
            </Button>
          ) : null}
          {canCreate ? (
            <Button size="sm" onClick={() => setFormUser(null)}>
              <Plus className="h-4 w-4" /> 新增用户
            </Button>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索用户名或账号"
              className="h-9 pl-9"
            />
          </div>
          <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
            <SelectTrigger className="h-9 w-32">
              <SelectValue placeholder="状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="active">启用</SelectItem>
              <SelectItem value="inactive">停用</SelectItem>
            </SelectContent>
          </Select>
          {selectedIds.length > 0 && canDelete ? (
            <Button
              variant="destructive"
              size="sm"
              onClick={() =>
                setDeleteUsers(rows.filter((row) => selectedIds.includes(String(row.id))))
              }
            >
              <Trash2 className="h-4 w-4" /> 删除所选 ({selectedIds.length})
            </Button>
          ) : null}
          <div className="ml-auto text-xs text-muted-foreground">共 {total} 条记录</div>
        </div>

        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id} className="whitespace-nowrap">
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-40 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-40 text-center text-sm text-muted-foreground">
                  没有符合条件的用户
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id} data-state={row.getIsSelected() ? "selected" : undefined}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="py-2.5">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            每页
            <Select
              value={String(pageSize)}
              onValueChange={(value) => { setPageSize(Number(value)); setPage(1); }}
            >
              <SelectTrigger className="h-7 w-16">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[10, 20, 50].map((size) => (
                  <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            条 · 第 {page} / {totalPages} 页
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      <UserDialog
        open={formUser !== undefined}
        onOpenChange={(open) => { if (!open) setFormUser(undefined); }}
        user={formUser}
        roles={roles}
        onSaved={reload}
      />
      <UserPermissionsDialog
        open={permissionUserId !== null}
        onOpenChange={(open) => { if (!open) setPermissionUserId(null); }}
        userId={permissionUserId}
        userName={permissionUserName}
        onSaved={reload}
      />
      <PasswordDialog
        open={passwordUser !== null}
        onOpenChange={(open) => { if (!open) setPasswordUser(null); }}
        userId={passwordUser?.id ?? null}
        userName={passwordUser?.name ?? ""}
      />
      <Dialog
        open={deleteUsers !== null}
        onOpenChange={(open) => { if (!open) setDeleteUsers(null); }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              将删除 {deleteUsers?.length ?? 0} 个用户，此操作不可恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteUsers(null)}>取消</Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
