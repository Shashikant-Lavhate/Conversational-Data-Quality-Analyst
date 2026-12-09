import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ShieldAlert, RotateCcw } from "lucide-react";
import type { AnalyticsResponse, ChartDatum } from "../types";
import { KpiCard } from "./KpiCard";

interface DashboardViewProps {
  analytics: AnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  statusFilter: string;
  currencyFilter: string;
  ruleFilter: string;
  onStatusFilterChange: (v: string) => void;
  onCurrencyFilterChange: (v: string) => void;
  onRuleFilterChange: (v: string) => void;
  onClearFilters: () => void;
  onDrillDown: (filterType: string, filterValue: string) => void;
}

const PIE_COLORS = ["#0d7c82", "#b0bec5"];
const BAR_COLOR = "#7ca5ac";
const BAR_HIGHLIGHT = "#0d7c82";

export const DashboardView: React.FC<DashboardViewProps> = ({
  analytics,
  loading,
  error,
  statusFilter,
  currencyFilter,
  ruleFilter,
  onStatusFilterChange,
  onCurrencyFilterChange,
  onRuleFilterChange,
  onClearFilters,
  onDrillDown,
}) => {
  if (loading && !analytics) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-xl border border-[#d6e2e4] bg-white"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-64 animate-pulse rounded-xl border border-[#d6e2e4] bg-white"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        Failed to load dashboard analytics: {error}
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="rounded-xl border border-[#d6e2e4] bg-white p-8 text-center text-sm text-[#5e787e]">
        No dataset loaded yet. Upload a CSV file to compute quality analytics.
      </div>
    );
  }

  const { summary } = analytics;
  const hasFilters = Boolean(statusFilter || currencyFilter || ruleFilter);

  const handleDatumClick = (datum?: ChartDatum) => {
    if (datum?.filter_type && datum?.filter_value) {
      onDrillDown(datum.filter_type, datum.filter_value);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f343a]">
            Data quality overview
          </h1>
          <p className="mt-0.5 text-xs text-[#547076]">
            Dataset: <span className="font-medium text-[#0f343a]">{summary.dataset_name}</span>
            {hasFilters && (
              <span className="ml-2 rounded bg-[#e3f1f2] px-2 py-0.5 text-[#0f343a]">
                Showing {analytics.filtered_total} filtered records
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-[#4a666c]">Filters:</span>
          <select
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            className="rounded-lg border border-[#cad9dc] bg-white px-2.5 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">Status: All</option>
            <option value="valid">Valid only</option>
            <option value="invalid">Invalid only</option>
          </select>

          <select
            value={currencyFilter}
            onChange={(e) => onCurrencyFilterChange(e.target.value)}
            className="rounded-lg border border-[#cad9dc] bg-white px-2.5 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">Currency: All</option>
            {analytics.available_currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={ruleFilter}
            onChange={(e) => onRuleFilterChange(e.target.value)}
            className="rounded-lg border border-[#cad9dc] bg-white px-2.5 py-1.5 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
          >
            <option value="">Error category: All</option>
            {analytics.available_rules.map((r) => (
              <option key={r} value={r}>
                Rule {r}
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              onClick={onClearFilters}
              className="inline-flex items-center gap-1 rounded-lg border border-[#cad9dc] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0f343a] hover:bg-[#eef5f6]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          label="Total records"
          value={summary.total_records}
          sublabel="Loaded invoice rows"
          onClick={() => onDrillDown("status", "")}
        />
        <KpiCard
          label="Valid records"
          value={summary.valid_records}
          sublabel="Passed rules R01–R09"
          tone="success"
          onClick={() => onDrillDown("status", "valid")}
        />
        <KpiCard
          label="Invalid records"
          value={summary.invalid_records}
          sublabel={`${summary.auto_fixable_count} auto-fixable · ${summary.manual_review_count} manual`}
          tone="danger"
          onClick={() => onDrillDown("status", "invalid")}
        />
        <KpiCard
          label="Quality score"
          value={`${summary.quality_score.toFixed(1)}%`}
          sublabel="Valid / Total × 100"
          tone="accent"
        />
        <KpiCard
          label="Exceptions"
          value={`${summary.resolved_exceptions} / ${summary.unresolved_exceptions}`}
          sublabel="Resolved / Unresolved"
        />
      </div>

      {/* Security Warning Banner (Excluded from Invoice Validity) */}
      {summary.security_warnings_count > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>{summary.security_warnings_count} Security warning(s) (Rule R10):</strong>{" "}
              Untrusted prompt-injection text detected in <code>notes</code>. Treated strictly as
              data and excluded from invoice validity & exception counts.
            </span>
          </div>
          <button
            onClick={() => onDrillDown("rule_id", "R10")}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
          >
            Inspect
          </button>
        </div>
      )}

      {/* 2x2 Charts Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 1. Validation Status Donut */}
        <div className="rounded-xl border border-[#d6e2e4] bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0f343a]">
              Validation status
            </h2>
            <span className="text-[11px] text-[#5e787e]">
              Click a slice to drill down
            </span>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={analytics.validation_status}
                  dataKey="count"
                  nameKey="label"
                  innerRadius={56}
                  outerRadius={84}
                  paddingAngle={2}
                  onClick={(entry) => handleDatumClick(entry as ChartDatum)}
                  className="cursor-pointer"
                >
                  {analytics.validation_status.map((entry, idx) => (
                    <Cell
                      key={entry.key}
                      fill={PIE_COLORS[idx % PIE_COLORS.length]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: number) => [`${value} records`, "Count"]}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex justify-center gap-6 text-xs text-[#4a666c]">
            {analytics.validation_status.map((d, idx) => (
              <button
                key={d.key}
                onClick={() => handleDatumClick(d)}
                className="flex items-center gap-1.5 hover:underline"
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                />
                <span>
                  {d.label}: <strong>{d.count}</strong>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 2. Errors by Rule */}
        <div className="rounded-xl border border-[#d6e2e4] bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0f343a]">
              Errors by rule
            </h2>
            <span className="text-[11px] text-[#5e787e]">
              Click a bar to drill down
            </span>
          </div>
          <div className="h-60">
            {analytics.errors_by_rule.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-[#5e787e]">
                No validation errors for the current filter selection.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.errors_by_rule}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eaf1f2" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#4a666c" }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#4a666c" }} />
                  <Tooltip formatter={(value: number) => [`${value} failures`, "Rule"]} />
                  <Bar
                    dataKey="count"
                    radius={[4, 4, 0, 0]}
                    className="cursor-pointer"
                    onClick={(entry) => handleDatumClick(entry as unknown as ChartDatum)}
                  >
                    {analytics.errors_by_rule.map((entry) => (
                      <Cell
                        key={entry.key}
                        fill={ruleFilter === entry.key ? BAR_HIGHLIGHT : BAR_COLOR}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* 3. Invoices by Currency */}
        <div className="rounded-xl border border-[#d6e2e4] bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0f343a]">
              Invoices by currency
            </h2>
            <span className="text-[11px] text-[#5e787e]">
              Click a bar to drill down
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.invoices_by_currency}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eaf1f2" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#4a666c" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#4a666c" }} />
                <Tooltip formatter={(value: number) => [`${value} invoices`, "Currency"]} />
                <Bar
                  dataKey="count"
                  radius={[4, 4, 0, 0]}
                  className="cursor-pointer"
                  onClick={(entry) => handleDatumClick(entry as unknown as ChartDatum)}
                >
                  {analytics.invoices_by_currency.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={
                        currencyFilter === entry.key
                          ? BAR_HIGHLIGHT
                          : ["INR", "USD", "EUR"].includes(entry.key)
                          ? BAR_COLOR
                          : "#d97706"
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. Payment Status */}
        <div className="rounded-xl border border-[#d6e2e4] bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0f343a]">
              Payment status
            </h2>
            <span className="text-[11px] text-[#5e787e]">
              Click a bar to drill down
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.payment_status}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eaf1f2" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#4a666c" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#4a666c" }} />
                <Tooltip formatter={(value: number) => [`${value} invoices`, "Payment status"]} />
                <Bar
                  dataKey="count"
                  radius={[4, 4, 0, 0]}
                  className="cursor-pointer"
                  onClick={(entry) => handleDatumClick(entry as unknown as ChartDatum)}
                >
                  {analytics.payment_status.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={
                        ["PAID", "UNPAID", "PARTIAL"].includes(entry.key)
                          ? BAR_COLOR
                          : "#d97706"
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Measured Quality Improvement (Real Snapshots Only) */}
      {analytics.quality_history.length > 1 && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs text-[#0f343a]">
          <div className="font-semibold">
            Measured quality improvement ({analytics.quality_history.length - 1} approved correction
            {analytics.quality_history.length - 1 === 1 ? "" : "s"})
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {analytics.quality_history.map((snap, idx) => (
              <React.Fragment key={`${snap.timestamp}-${idx}`}>
                <span className="rounded-md border border-teal-200 bg-white px-2 py-0.5 font-mono text-[11px]">
                  {snap.label}: <strong>{snap.quality_score.toFixed(1)}%</strong> ({snap.valid_records}/
                  {snap.valid_records + snap.invalid_records})
                </span>
                {idx < analytics.quality_history.length - 1 && (
                  <span className="text-teal-700">→</span>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      <p className="text-xs text-[#547076]">
        Select any chart category to drill down into matching invoice records. All KPIs and charts
        refresh automatically after approved corrections.
      </p>
    </div>
  );
};
