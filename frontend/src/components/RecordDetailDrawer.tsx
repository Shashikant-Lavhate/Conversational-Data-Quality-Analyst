import React from "react";
import {
  CheckCircle2,
  XCircle,
  ShieldAlert,
  Ban,
  MessageSquare,
  X,
} from "lucide-react";
import type { RecordValidationResult } from "../types";

interface RecordDetailDrawerProps {
  record: RecordValidationResult | null;
  onClose: () => void;
  onAskAi: (record: RecordValidationResult) => void;
}

export const RecordDetailDrawer: React.FC<RecordDetailDrawerProps> = ({
  record,
  onClose,
  onAskAi,
}) => {
  if (!record) return null;

  return (
    <div className="rounded-xl border border-[#d6e2e4] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between border-b border-[#e5eef0] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-[#0f343a]">
              Record #{record.record_id}
            </h3>
            {record.is_valid ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Valid
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
                <XCircle className="h-3.5 w-3.5" />
                Invalid ({record.errors.length})
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#547076]">
            Invoice: {record.record.invoice_id || "(missing)"} · Customer:{" "}
            {record.record.customer_id || "(missing)"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onAskAi(record)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f343a] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#155e63]"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Ask AI about this record
          </button>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-[#5e787e] hover:bg-[#eef5f6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Field grid */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {Object.entries(record.record).map(([key, val]) => (
          <div
            key={key}
            className="rounded-lg border border-[#e5eef0] bg-[#f8fbfb] p-2"
          >
            <div className="text-[10px] font-medium uppercase text-[#5e787e]">
              {key}
            </div>
            <div className="mt-0.5 break-all font-mono text-xs text-[#112a2f]">
              {val || <span className="text-slate-400">(empty)</span>}
            </div>
          </div>
        ))}
      </div>

      {/* Findings */}
      {(record.errors.length > 0 ||
        record.blocked_rules.length > 0 ||
        record.security_warnings.length > 0) && (
        <div className="mt-4 space-y-2">
          {record.errors.map((err, i) => (
            <div
              key={`err-${i}`}
              className="rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-xs text-rose-900"
            >
              <div className="font-semibold">
                {err.rule_id} — {err.rule_name} ({err.field})
              </div>
              <div className="mt-0.5">{err.message}</div>
              {err.auto_fixable && err.expected_value && (
                <div className="mt-1 font-medium text-teal-800">
                  Auto-fixable proposal available: {err.expected_value}
                </div>
              )}
            </div>
          ))}

          {record.blocked_rules.map((blk, i) => (
            <div
              key={`blk-${i}`}
              className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700"
            >
              <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
              <div>
                <span className="font-semibold">
                  {blk.rule_id} — {blk.rule_name} (Blocked):
                </span>{" "}
                {blk.message}
              </div>
            </div>
          ))}

          {record.security_warnings.map((warn, i) => (
            <div
              key={`warn-${i}`}
              className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900"
            >
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <div>
                <span className="font-semibold">
                  {warn.rule_id} — Security warning:
                </span>{" "}
                {warn.message}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
