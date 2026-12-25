/**
 * Sorting, paging and selection for a list that is already in memory. No markup lives here;
 * components/workspace/data-table.tsx renders the result with the shadcn Table.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

export type SortDirection = "asc" | "desc";
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export type SortValue = string | number | boolean | Date | null | undefined;

function compare(a: SortValue, b: SortValue): number {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1; // blanks last
  if (a instanceof Date || b instanceof Date) return new Date(a as Date).getTime() - new Date(b as Date).getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export interface UseTableOptions<T> {
  rows: T[];
  getRowId: (row: T) => string;
  /** How to read the value a column sorts by. Columns without an entry are not sortable. */
  sortValues: Record<string, ((row: T) => SortValue) | undefined>;
  initialSort?: SortState | null;
  pageSize?: number;
}

export function useTable<T>({ rows, getRowId, sortValues, initialSort = null, pageSize: initialPageSize = 25 }: UseTableOptions<T>) {
  const [sort, setSort] = useState<SortState | null>(initialSort);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const sorted = useMemo(() => {
    const read = sort ? sortValues[sort.columnId] : undefined;
    if (!sort || !read) return rows;
    const factor = sort.direction === "asc" ? 1 : -1;
    return rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => {
        const va = read(a.row);
        const vb = read(b.row);
        const emptyA = va === null || va === undefined || va === "";
        const emptyB = vb === null || vb === undefined || vb === "";
        if (emptyA !== emptyB) return emptyA ? 1 : -1; // blanks stay last in both directions
        return compare(va, vb) * factor || a.index - b.index;
      })
      .map((entry) => entry.row);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sortValues is a fresh object each render
  }, [rows, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePageIndex = Math.min(pageIndex, pageCount - 1);
  const pageRows = useMemo(
    () => sorted.slice(safePageIndex * pageSize, safePageIndex * pageSize + pageSize),
    [sorted, safePageIndex, pageSize]
  );

  // Rows that disappeared (filtered out, deleted) are dropped from the selection.
  useEffect(() => {
    setSelected((current) => {
      if (current.size === 0) return current;
      const ids = new Set(rows.map(getRowId));
      const next = new Set([...current].filter((id) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getRowId is stable by contract
  }, [rows]);

  const toggleSort = useCallback((columnId: string) => {
    setSort((current) => {
      if (!current || current.columnId !== columnId) return { columnId, direction: "asc" };
      if (current.direction === "asc") return { columnId, direction: "desc" };
      return null;
    });
    setPageIndex(0);
  }, []);

  const toggleRow = useCallback((id: string, on?: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (on ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const pageIds = useMemo(() => pageRows.map(getRowId), [pageRows, getRowId]);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const someOnPageSelected = pageIds.some((id) => selected.has(id));

  const togglePage = useCallback(
    (on: boolean) => {
      setSelected((current) => {
        const next = new Set(current);
        for (const id of pageIds) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
    [pageIds]
  );

  return {
    sort,
    toggleSort,
    pageRows,
    total: sorted.length,
    pageIndex: safePageIndex,
    pageCount,
    pageSize,
    setPageIndex,
    setPageSize: (size: number) => {
      setPageSize(size);
      setPageIndex(0);
    },
    selected,
    selectedRows: useMemo(() => rows.filter((row) => selected.has(getRowId(row))), [rows, selected, getRowId]),
    toggleRow,
    togglePage,
    clearSelection: useCallback(() => setSelected(new Set()), []),
    allOnPageSelected,
    someOnPageSelected,
  };
}
