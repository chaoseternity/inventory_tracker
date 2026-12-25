"use client"

import * as React from "react"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ChevronsUpDownIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useTable, type SortState, type SortValue } from "@/lib/client/use-table"
import { cn } from "@/lib/utils"

export interface DataTableColumn<T> {
  id: string
  header: React.ReactNode
  cell: (row: T) => React.ReactNode
  /** Makes the column sortable by this value. */
  sortValue?: (row: T) => SortValue
  align?: "left" | "right"
  /** Tailwind classes for both the header and the cells, e.g. "hidden md:table-cell w-40". */
  className?: string
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[]
  rows: T[]
  getRowId: (row: T) => string
  /** Makes the whole row clickable (open the detail page). Controls inside a cell still work. */
  onRowClick?: (row: T) => void
  /** Shown instead of the table body when there are no rows. */
  empty?: React.ReactNode
  initialSort?: SortState | null
  pageSize?: number
  /** Adds a checkbox column and reports the selection. */
  selectable?: boolean
  /** Rendered above the table while rows are selected (bulk actions). */
  selectionBar?: (selectedRows: T[], clear: () => void) => React.ReactNode
  /** What a row is called in the footer: ["item", "items"]. */
  noun?: [string, string]
  className?: string
}

const PAGE_SIZES = [10, 25, 50, 100]

/** The shadcn data-table block, made generic: sortable headers, paging, optional selection. */
export function DataTable<T>({
  columns,
  rows,
  getRowId,
  onRowClick,
  empty,
  initialSort = null,
  pageSize = 25,
  selectable = false,
  selectionBar,
  noun = ["row", "rows"],
  className,
}: DataTableProps<T>) {
  const sortValues = Object.fromEntries(columns.map((column) => [column.id, column.sortValue]))
  const table = useTable({ rows, getRowId, sortValues, initialSort, pageSize })
  const columnCount = columns.length + (selectable ? 1 : 0)

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {selectable && table.selectedRows.length > 0 && selectionBar ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
          <span className="font-medium">{table.selectedRows.length} selected</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {selectionBar(table.selectedRows, table.clearSelection)}
            <Button variant="ghost" size="sm" onClick={table.clearSelection}>
              Clear
            </Button>
          </div>
        </div>
      ) : null}
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted">
            <TableRow>
              {selectable ? (
                <TableHead className="w-10">
                  <Checkbox
                    checked={table.allOnPageSelected}
                    indeterminate={table.someOnPageSelected && !table.allOnPageSelected}
                    onCheckedChange={(value) => table.togglePage(!!value)}
                    aria-label="Select all on this page"
                  />
                </TableHead>
              ) : null}
              {columns.map((column) => {
                const active = table.sort?.columnId === column.id ? table.sort.direction : null
                return (
                  <TableHead
                    key={column.id}
                    className={cn(column.align === "right" && "text-right", column.className)}
                    aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : undefined}
                  >
                    {column.sortValue ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className={cn("-mx-2 h-7", column.align === "right" && "ml-auto")}
                        onClick={() => table.toggleSort(column.id)}
                      >
                        {column.header}
                        {active === "asc" ? (
                          <ArrowUpIcon data-icon="inline-end" />
                        ) : active === "desc" ? (
                          <ArrowDownIcon data-icon="inline-end" />
                        ) : (
                          <ChevronsUpDownIcon data-icon="inline-end" className="opacity-50" />
                        )}
                      </Button>
                    ) : (
                      column.header
                    )}
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.pageRows.length > 0 ? (
              table.pageRows.map((row) => {
                const id = getRowId(row)
                return (
                  <TableRow
                    key={id}
                    data-state={table.selected.has(id) ? "selected" : undefined}
                    className={cn(onRowClick && "cursor-pointer outline-none focus-visible:bg-muted")}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={
                      onRowClick
                        ? (event) => {
                            // Enter on the row itself opens it; keys pressed inside a control are theirs.
                            if (event.key === "Enter" && event.target === event.currentTarget) onRowClick(row)
                          }
                        : undefined
                    }
                    onClick={
                      onRowClick
                        ? (event) => {
                            // Clicks on buttons, links, checkboxes and menus inside the row are theirs.
                            if ((event.target as HTMLElement).closest("a,button,input,label,[role=menuitem],[role=checkbox],[data-no-row-click]")) return
                            onRowClick(row)
                          }
                        : undefined
                    }
                  >
                    {selectable ? (
                      <TableCell className="w-10">
                        <Checkbox
                          checked={table.selected.has(id)}
                          onCheckedChange={(value) => table.toggleRow(id, !!value)}
                          aria-label="Select row"
                        />
                      </TableCell>
                    ) : null}
                    {columns.map((column) => (
                      <TableCell
                        key={column.id}
                        className={cn(column.align === "right" && "text-right", column.className)}
                      >
                        {column.cell(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                )
              })
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columnCount} className="h-32 text-center text-muted-foreground">
                  {empty ?? "No results."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {table.total > Math.min(...PAGE_SIZES) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="text-muted-foreground">
            {table.total} {table.total === 1 ? noun[0] : noun[1]}
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden items-center gap-2 sm:flex">
              <span className="text-muted-foreground">Rows per page</span>
              <Select
                value={String(table.pageSize)}
                onValueChange={(value) => table.setPageSize(Number(value))}
                items={PAGE_SIZES.map((size) => ({ label: String(size), value: String(size) }))}
              >
                <SelectTrigger size="sm" className="w-20" aria-label="Rows per page">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent side="top">
                  <SelectGroup>
                    {PAGE_SIZES.map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <span className="font-medium whitespace-nowrap">
              Page {table.pageIndex + 1} of {table.pageCount}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="hidden size-8 sm:flex"
                onClick={() => table.setPageIndex(0)}
                disabled={table.pageIndex === 0}
              >
                <span className="sr-only">First page</span>
                <ChevronsLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                onClick={() => table.setPageIndex(table.pageIndex - 1)}
                disabled={table.pageIndex === 0}
              >
                <span className="sr-only">Previous page</span>
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                onClick={() => table.setPageIndex(table.pageIndex + 1)}
                disabled={table.pageIndex >= table.pageCount - 1}
              >
                <span className="sr-only">Next page</span>
                <ChevronRightIcon />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="hidden size-8 sm:flex"
                onClick={() => table.setPageIndex(table.pageCount - 1)}
                disabled={table.pageIndex >= table.pageCount - 1}
              >
                <span className="sr-only">Last page</span>
                <ChevronsRightIcon />
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
