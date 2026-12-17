"use client";

import * as React from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type FilterFn,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Filter,
  GripVertical,
  Scan,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { SqlResult } from "@/lib/notebooks";

type CellValue = string | number | boolean | null;
interface DataRow {
  key: number;
  values: CellValue[];
}
type ColumnKind = "str" | "num";
type TextFilter = string[];
type RangeFilter = { min: string; max: string };
type FilterValue = TextFilter | RangeFilter;
interface DistinctValue {
  value: string;
  count: number;
}

function cellText(value: CellValue): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** 字符串按选中值集合筛选，数值按最小 / 最大值范围筛选。 */
const valueFilter: FilterFn<DataRow> = (row, columnId, filterValue) => {
  if (!filterValue) return true;
  const raw = row.getValue<CellValue>(columnId);
  if (Array.isArray(filterValue)) return filterValue.includes(cellText(raw));
  const range = filterValue as RangeFilter;
  if (typeof raw !== "number") return false;
  const min = range.min === "" ? Number.NEGATIVE_INFINITY : Number(range.min);
  const max = range.max === "" ? Number.POSITIVE_INFINITY : Number(range.max);
  return raw >= min && raw <= max;
};

/** 依据整列非空值推断类型：全为数字视为数值列，其余按字符串列。 */
function inferKinds(result: SqlResult): ColumnKind[] {
  return result.columns.map((_, index) => {
    const values = result.rows
      .map((row) => row[index])
      .filter((value) => value !== null && value !== undefined);
    return values.length > 0 && values.every((value) => typeof value === "number")
      ? "num"
      : "str";
  });
}

/** 统计某列各唯一值的出现次数（字符串筛选器用）。 */
function distinctValues(result: SqlResult, index: number): DistinctValue[] {
  const counts = new Map<string, number>();
  result.rows.forEach((row) => {
    const text = cellText(row[index] ?? null);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  });
  return Array.from(counts.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true }));
}

/** 可拖拽、带列操作与该列专属筛选面板的列头。 */
function SortableHeader({
  id,
  label,
  table,
  kind,
  distinct,
}: {
  id: string;
  label: string;
  table: ReturnType<typeof useReactTable<DataRow>>;
  kind: ColumnKind;
  distinct: DistinctValue[];
}) {
  const column = table.getColumn(id);
  const [mode, setMode] = React.useState<"menu" | "filter">("menu");
  const [valueQuery, setValueQuery] = React.useState("");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id });
  const sorted = column?.getIsSorted();
  const current = column?.getFilterValue() as FilterValue | undefined;
  const allValues = React.useMemo(() => distinct.map((item) => item.value), [distinct]);
  const selected = Array.isArray(current) ? current : allValues;
  const range: RangeFilter =
    current && !Array.isArray(current) ? current : { min: "", max: "" };
  const matchedDistinct = distinct.filter((item) =>
    item.value.toLowerCase().includes(valueQuery.toLowerCase())
  );

  function applySelected(value: string, checked: boolean) {
    const next = checked
      ? Array.from(new Set([...selected, value]))
      : selected.filter((item) => item !== value);
    // 全选等价于不筛选。
    column?.setFilterValue(next.length === allValues.length ? undefined : next);
  }

  function applyRange(patch: Partial<RangeFilter>) {
    const next = { ...range, ...patch };
    column?.setFilterValue(next.min === "" && next.max === "" ? undefined : next);
  }

  return (
    <th
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 20 : undefined,
      }}
      className={`group relative whitespace-nowrap border-b border-r border-slate-200 bg-slate-50 px-2 py-1.5 text-left font-medium text-slate-600 ${
        isDragging ? "opacity-80 shadow-md" : ""
      }`}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          title="拖动调整列顺序"
          className="cursor-grab touch-none text-slate-300 hover:text-slate-500 active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <span className="select-none" title={label}>
          {label}
        </span>
        {sorted && (
          <span className="text-emerald-600">
            {sorted === "asc" ? (
              <ArrowUp className="h-3 w-3" />
            ) : (
              <ArrowDown className="h-3 w-3" />
            )}
          </span>
        )}
        <DropdownMenu
          onOpenChange={(open) => {
            if (!open) {
              setMode("menu");
              setValueQuery("");
            }
          }}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={current ? "列操作（已筛选）" : "列操作"}
              className={`ml-auto rounded p-0.5 hover:bg-slate-200 hover:text-slate-600 ${
                current ? "text-emerald-600" : "text-slate-400"
              }`}
            >
              {current ? (
                <Filter className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="text-xs">
            {mode === "menu" ? (
              <>
                <DropdownMenuLabel className="text-[11px] text-slate-400">
                  列操作
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => column?.toggleSorting(false)}>
                  <ArrowUp className="h-3.5 w-3.5" /> 升序
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => column?.toggleSorting(true)}>
                  <ArrowDown className="h-3.5 w-3.5" /> 降序
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    setMode("filter");
                  }}
                >
                  <Filter className="h-3.5 w-3.5" /> 筛选{current ? "（已设置）" : ""}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => column?.toggleVisibility(false)}>
                  <EyeOff className="h-3.5 w-3.5" /> 隐藏此列
                </DropdownMenuItem>
              </>
            ) : (
              <div className="w-60" onClick={(event) => event.stopPropagation()}>
                <div className="flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-500">
                  <Filter className="h-3 w-3" /> {label} 的筛选器
                </div>
                <DropdownMenuSeparator />
                {kind === "str" ? (
                  <>
                    <div className="px-2 py-1">
                      <Input
                        value={valueQuery}
                        onChange={(event) => setValueQuery(event.target.value)}
                        onKeyDown={(event) => event.stopPropagation()}
                        placeholder="搜索值…"
                        className="h-6 w-full text-[11px]"
                      />
                    </div>
                    <div className="max-h-52 overflow-y-auto">
                      {matchedDistinct.length === 0 ? (
                        <div className="px-2 py-2 text-[11px] text-slate-400">
                          无匹配值
                        </div>
                      ) : (
                        matchedDistinct.map((item) => (
                          <DropdownMenuCheckboxItem
                            key={item.value}
                            checked={selected.includes(item.value)}
                            onCheckedChange={(checked) => applySelected(item.value, !!checked)}
                            onSelect={(event) => event.preventDefault()}
                            className="pr-2 text-[11px]"
                          >
                            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                              <span className="truncate">{item.value}</span>
                              <span className="shrink-0 text-[10px] text-slate-400">
                                {item.count}
                              </span>
                            </span>
                          </DropdownMenuCheckboxItem>
                        ))
                      )}
                    </div>
                  </>
                ) : (
                  <div className="space-y-2 px-2 py-2">
                    <label className="flex items-center gap-2 text-[11px] text-slate-500">
                      最小值
                      <Input
                        type="number"
                        value={range.min}
                        onChange={(event) => applyRange({ min: event.target.value })}
                        onKeyDown={(event) => event.stopPropagation()}
                        placeholder="最小"
                        className="h-6 w-full text-[11px]"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-[11px] text-slate-500">
                      最大值
                      <Input
                        type="number"
                        value={range.max}
                        onChange={(event) => applyRange({ max: event.target.value })}
                        onKeyDown={(event) => event.stopPropagation()}
                        placeholder="最大"
                        className="h-6 w-full text-[11px]"
                      />
                    </label>
                  </div>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    column?.setFilterValue(undefined);
                    setValueQuery("");
                  }}
                >
                  <X className="h-3.5 w-3.5" /> 清除筛选
                </DropdownMenuItem>
              </div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </th>
  );
}

/**
 * SQL SELECT 结果表：TanStack Table + dnd kit。
 * 列头可拖拽排序；每列「更多」菜单支持升序 / 降序 / 该列专属筛选 / 隐藏；
 * 隐藏列在工具栏以标签保留，双击恢复；行首 Scan 图标点击弹窗展示整行数据。
 */
export function SqlResultTable({ result, fontSize }: { result: SqlResult; fontSize: number }) {
  const columnIds = React.useMemo(
    () => result.columns.map((_, index) => `col_${index}`),
    [result.columns]
  );

  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [columnOrder, setColumnOrder] = React.useState<string[]>(columnIds);
  const [detailRow, setDetailRow] = React.useState<DataRow | null>(null);

  const data = React.useMemo<DataRow[]>(
    () => result.rows.map((values, index) => ({ key: index, values })),
    [result.rows]
  );

  const kinds = React.useMemo(() => inferKinds(result), [result]);
  const distinctByColumn = React.useMemo(() => {
    const map = new Map<string, DistinctValue[]>();
    result.columns.forEach((_, index) => {
      map.set(`col_${index}`, distinctValues(result, index));
    });
    return map;
  }, [result]);

  const columns = React.useMemo<ColumnDef<DataRow>[]>(
    () =>
      result.columns.map((name, index) => ({
        id: `col_${index}`,
        header: name,
        accessorFn: (row) => row.values[index],
        filterFn: valueFilter,
      })),
    [result.columns]
  );

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnFilters, columnVisibility, columnOrder },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onColumnOrderChange: setColumnOrder,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });
  // 新结果到达时重置所有表格状态，避免沿用上一次查询的排序 / 筛选 / 显隐。
  React.useEffect(() => {
    setSorting([]);
    setColumnFilters([]);
    setColumnVisibility({});
    setColumnOrder(columnIds);
    setDetailRow(null);
    table.setPageIndex(0);
    // 仅在拿到新结果时重置；table 实例稳定，不需要作为依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setColumnOrder((order) => {
      const from = order.indexOf(String(active.id));
      const to = order.indexOf(String(over.id));
      if (from < 0 || to < 0) return order;
      return arrayMove(order, from, to);
    });
  }

  const visibleHeaders = table.getHeaderGroups()[0]?.headers ?? [];
  const hiddenColumns = table.getAllLeafColumns().filter((column) => !column.getIsVisible());
  const pageCount = table.getPageCount();
  const pageIndex = table.getState().pagination.pageIndex;
  const pageSize = table.getState().pagination.pageSize;
  const filteredCount = table.getFilteredRowModel().rows.length;

  return (
    <div className="mt-2">
      <div
        className="flex flex-wrap items-center gap-2 text-slate-500"
        style={{ fontSize: Math.max(10, fontSize - 2) }}
      >
        <span>
          {filteredCount} 行 · 显示 {table.getVisibleLeafColumns().length}/{result.columns.length} 列
          {filteredCount !== result.rows.length && ` （从 ${result.rows.length} 行筛选）`}
        </span>
        {hiddenColumns.length > 0 && (
          <span className="flex items-center gap-1">
            已隐藏：
            {hiddenColumns.map((column) => (
              <button
                key={column.id}
                type="button"
                title="双击显示此列"
                onDoubleClick={() => column.toggleVisibility(true)}
                className="rounded border border-dashed border-slate-300 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-emerald-400 hover:text-emerald-600"
              >
                {String(column.columnDef.header)}
              </button>
            ))}
          </span>
        )}
        {columnFilters.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-1.5 text-[11px]"
            onClick={() => table.resetColumnFilters()}
          >
            <X className="h-3 w-3" /> 清除全部筛选
          </Button>
        )}
      </div>

      <div className="mt-1 max-h-80 overflow-auto rounded border border-slate-200">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <table className="w-full border-collapse text-left" style={{ fontSize }}>
            <thead className="sticky top-0 z-10">
              <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
                <tr>
                  <th className="w-9 border-b border-r border-slate-200 bg-slate-50 px-2 py-1.5 text-center font-medium text-slate-400">
                    <Scan className="mx-auto h-3.5 w-3.5" />
                  </th>
                  {visibleHeaders.map((header) => {
                    const index = Number(header.column.id.replace("col_", ""));
                    return (
                      <SortableHeader
                        key={header.id}
                        id={header.column.id}
                        label={String(header.column.columnDef.header)}
                        table={table}
                        kind={kinds[index] ?? "str"}
                        distinct={distinctByColumn.get(header.column.id) ?? []}
                      />
                    );
                  })}
                </tr>
              </SortableContext>
            </thead>
            <tbody className="tabular-nums text-slate-700">
              {table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleHeaders.length + 1}
                    className="border-b border-slate-100 px-3 py-4 text-center text-slate-400"
                  >
                    无匹配数据
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-emerald-50/40">
                    <td className="border-b border-r border-slate-100 px-2 py-1 text-center">
                      <button
                        type="button"
                        title="查看此行数据"
                        onClick={() => setDetailRow(row.original)}
                        className="rounded p-0.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-700"
                      >
                        <Scan className="h-3.5 w-3.5" />
                      </button>
                    </td>
                    {row.getVisibleCells().map((cell) => {
                      const value = cell.getValue<CellValue>();
                      const isNull = value === null || value === undefined;
                      return (
                        <td
                          key={cell.id}
                          className="max-w-[320px] truncate border-b border-slate-100 px-2.5 py-1"
                          title={cellText(value)}
                        >
                          {isNull ? (
                            <span className="italic text-slate-400">NULL</span>
                          ) : (
                            flexRender(cell.column.columnDef.cell, cell.getContext())
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </DndContext>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <div className="flex items-center gap-1.5">
          <span>每页</span>
          <select
            value={pageSize}
            onChange={(event) => table.setPageSize(Number(event.target.value))}
            className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px]"
          >
            {[10, 20, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <span>行</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span>
            第 {pageCount === 0 ? 0 : pageIndex + 1} / {pageCount} 页 · 共 {filteredCount} 行
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-6 w-6 p-0"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
            title="上一页"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-6 w-6 p-0"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
            title="下一页"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <Dialog open={!!detailRow} onOpenChange={(open) => !open && setDetailRow(null)}>
        <DialogContent className="max-h-[80vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>行数据</DialogTitle>
            <DialogDescription>第 {(detailRow?.key ?? 0) + 1} 行的全部字段</DialogDescription>
          </DialogHeader>
          <div className="divide-y divide-slate-100 rounded border border-slate-200">
            {result.columns.map((name, index) => (
              <div key={index} className="grid grid-cols-[minmax(0,40%)_1fr] gap-2 px-3 py-2 text-xs">
                <span className="break-words font-medium text-slate-500">{name}</span>
                <span className="break-all text-slate-800">
                  {detailRow ? cellText(detailRow.values[index]) : ""}
                </span>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
