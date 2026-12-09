import React, { useMemo, useState } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  flexRender,
  createColumnHelper,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowUpDown,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  Search,
  X,
} from "lucide-react";
import type { GridFilters, RecordValidationResult } from "../types";

interface InvoiceTableProps {
  records: RecordValidationResult[];
  loading: boolean;
  selectedRecordId: string | null;
  onSelectRecord: (record: RecordValidationResult) => void;
  filters: GridFilters;
  onFiltersChange: (next: GridFilters) => void;
  availableCurrencies: string[];
  availableRules: string[];
  compact?: boolean;
}

const columnHelper = createColumnHelper<RecordValidationResult>();

export const InvoiceTable: React.FC<InvoiceTableProps> = ({
  records,
  loading,
  selectedRecordId,
  onSelectRecord,
  filters,
  onFiltersChange,
  availableCurrencies,
  availableRules,
  compact = false,
}) => {
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo(() => {
    const base = [
      columnHelper.accessor("record_id", {
        header: "Record",
        cell: (info) => (
          <span className="font-mono text-xs font-medium text-[#0f343a]">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor((row) => row.record.invoice_id || "", {
        id: "invoice_id",
        header: "Invoice",
        cell: (info) => (
          <span className="text-xs text-[#1d393f]">
            {info.getValue() || <em className="text-rose-600">(missing)</em>}
          </span>
        ),
      }),
      columnHelper.accessor((row) => row.record.total_amount || "", {
        id: "total_amount",
        header: "Total",
        cell: (info) => (
          <span className="font-mono text-xs text-[#1d393f]">
            {info.getValue() || <em className="text-rose-600">(missing)</em>}
          </span>
        ),
      }),
      columnHelper.accessor((row) => row.record.currency || "", {
        id: "currency",
        header: "Currency",
        cell: (info) => (
          <span className="text-xs text-[#1d393f]">
            {info.getValue() || <em className="text-rose-600">(empty)</em>}
          </span>
        ),
      }),
    ];

    if (!compact) {
      base.push(
        columnHelper.accessor((row) => row.record.customer_id || "", {
          id: "customer_id",
          header: "Customer",
          cell: (info) => (
            <span className="text-xs text-[#1d393f]">
              {info.getValue() || <em className="text-rose-600">(missing)</em>}
            </span>
          ),
        }),
        columnHelper.accessor((row) => row.record.payment_status || "", {
          id: "payment_status",
          header: "Payment",
          cell: (info) => (
            <span className="text-xs text-[#1d393f]">
              {info.getValue() || <em className="text-rose-600">(empty)</em>}
            </span>
          ),
        })
      );
    }

    base.push(
      columnHelper.accessor((row): string => (row.is_valid ? "valid" : "invalid"), {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const r = row.original;
          const ruleCodes = Array.from(new Set(r.errors.map((e) => e.rule_id)));
          return (
            <div className="flex flex-wrap items-center gap-1">
              {r.is_valid ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800">
                  <CheckCircle2 className="h-3 w-3" />
                  Valid
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                  <XCircle className="h-3 w-3" />
                  {ruleCodes.join(", ")}
                </span>
              )}
              {r.security_warnings.length > 0 && (
                <span
                  title="R10 security warning in notes (excluded from validity)"
                  className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                >
                  <ShieldAlert className="h-3 w-3" />
                  R10
                </span>
              )}
            </div>
          );
        },
      })
    );

    return base;
  }, [compact]);

  const table = useReactTable({
    data: records,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: {
      pagination: { pageSize: compact ? 10 : 15 },
    },
  });

  const hasFilters = Boolean(
    filters.status ||
      filters.currency ||
      filters.rule_id ||
      filters.payment_status ||
      filters.search
  );

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#d6e2e4] bg-white shadow-sm">
      {/* Header & Filters */}
      <div className="border-b border-[#e5eef0] p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#0f343a]">
            Invoice records
          </h2>
          {hasFilters && (
            <button
              onClick={() =>
                onFiltersChange({
                  status: "",
                  currency: "",
                  rule_id: "",
                  payment_status: "",
                  search: "",
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[#eef5f6] px-2 py-1 text-[11px] font-medium text-[#0f343a] hover:bg-[#dfecee]"
            >
              <X className="h-3 w-3" />
              Clear filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[160px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#6b868c]" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) =>
                onFiltersChange({ ...filters, search: e.target.value })
              }
              placeholder="Search record, invoice, rule..."
              className="w-full rounded-lg border border-[#cad9dc] bg-[#f8fbfb] py-1.5 pl-8 pr-2.5 text-xs text-[#112a2f] placeholder:text-[#7c9499] focus:border-[#0d7c82] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={filters.status}
            onChange={(e) =>
              onFiltersChange({ ...filters, status: e.target.value })
            }
            className="rounded-lg border border-[#cad9dc] bg-white px-2 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">All status</option>
            <option value="valid">Valid</option>
            <option value="invalid">Invalid</option>
          </select>

          <select
            value={filters.currency}
            onChange={(e) =>
              onFiltersChange({ ...filters, currency: e.target.value })
            }
            className="rounded-lg border border-[#cad9dc] bg-white px-2 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">All currency</option>
            {availableCurrencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={filters.rule_id}
            onChange={(e) =>
              onFiltersChange({ ...filters, rule_id: e.target.value })
            }
            className="rounded-lg border border-[#cad9dc] bg-white px-2 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">All rules</option>
            {availableRules.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            <option value="R10">R10 (Security)</option>
          </select>

          <select
            value={filters.payment_status}
            onChange={(e) =>
              onFiltersChange({ ...filters, payment_status: e.target.value })
            }
            className="rounded-lg border border-[#cad9dc] bg-white px-2 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">All payment</option>
            <option value="PAID">PAID</option>
            <option value="UNPAID">UNPAID</option>
            <option value="PARTIAL">PARTIAL</option>
            <option value="UNKNOWN">UNKNOWN</option>
            <option value="(empty)">(empty)</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-6 text-center text-xs text-[#5e787e]">
            Loading records...
          </div>
        ) : records.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#5e787e]">
            No invoice records match the current filters.
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 bg-[#f6fafa] text-[11px] font-semibold uppercase tracking-wide text-[#4a666c]">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id} className="border-b border-[#e5eef0]">
                  {hg.headers.map((header) => (
                    <th
                      key={header.id}
                      onClick={header.column.getToggleSortingHandler()}
                      className="cursor-pointer select-none px-3 py-2.5 hover:text-[#0f343a]"
                    >
                      <div className="inline-flex items-center gap-1">
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                        <ArrowUpDown className="h-3 w-3 opacity-50" />
                      </div>
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-[#eef4f5]">
              {table.getRowModel().rows.map((row) => {
                const isSelected = row.original.record_id === selectedRecordId;
                return (
                  <tr
                    key={row.id}
                    onClick={() => onSelectRecord(row.original)}
                    className={`cursor-pointer transition ${
                      isSelected
                        ? "bg-[#e3f1f2] ring-1 ring-inset ring-[#0d7c82]/40"
                        : "hover:bg-[#f4f8f8]"
                    }`}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-3 py-2">
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between border-t border-[#e5eef0] px-3.5 py-2.5 text-xs text-[#547076]">
        <span>
          Showing{" "}
          {records.length === 0
            ? 0
            : table.getState().pagination.pageIndex *
                table.getState().pagination.pageSize +
              1}
          –
          {Math.min(
            (table.getState().pagination.pageIndex + 1) *
              table.getState().pagination.pageSize,
            records.length
          )}{" "}
          of {records.length} records
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            className="rounded border border-[#cad9dc] px-2 py-1 text-xs disabled:opacity-40 hover:bg-[#eef5f6]"
          >
            Prev
          </button>
          <span className="px-1 text-[11px]">
            {table.getState().pagination.pageIndex + 1} /{" "}
            {Math.max(1, table.getPageCount())}
          </span>
          <button
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            className="rounded border border-[#cad9dc] px-2 py-1 text-xs disabled:opacity-40 hover:bg-[#eef5f6]"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
};
