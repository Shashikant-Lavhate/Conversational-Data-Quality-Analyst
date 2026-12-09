import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  Plus,
  Sparkles,
  Check,
  X,
  AlertTriangle,
  Wrench,
  Loader2,
  Bug,
} from "lucide-react";
import type {
  ChatMessage,
  ChatSession,
  RecordValidationResult,
  StructuredBlock,
} from "../types";

interface ChatPanelProps {
  sessions: ChatSession[];
  activeSession: ChatSession | null;
  selectedRecord: RecordValidationResult | null;
  onClearSelectedRecord: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewChat: () => void;
  onSendMessage: (text: string, simulateToolFailure?: boolean) => Promise<void>;
  onApproveProposal: (proposalId: string) => Promise<void>;
  onRejectProposal: (proposalId: string) => Promise<void>;
  proposalStates: Record<string, "pending" | "approved" | "rejected" | "stale" | "loading">;
  isStreaming: boolean;
  streamingText: string;
  streamingMeta: { agent_name: string; tools_used: string[] } | null;
  chatError: string | null;
}

const QUICK_PROMPTS = [
  "Summarize this dataset and show invalid records.",
  "Which records violate the validation rules?",
  "Why did this record fail? Show the rule.",
  "Suggest a fix for that record.",
  "Show the breakdown of validation errors.",
];

export const ChatPanel: React.FC<ChatPanelProps> = ({
  sessions,
  activeSession,
  selectedRecord,
  onClearSelectedRecord,
  onSelectSession,
  onNewChat,
  onSendMessage,
  onApproveProposal,
  onRejectProposal,
  proposalStates,
  isStreaming,
  streamingText,
  streamingMeta,
  chatError,
}) => {
  const [input, setInput] = useState("");
  const [simulateFailure, setSimulateFailure] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeSession?.messages, streamingText, isStreaming]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    const shouldFail = simulateFailure;
    if (simulateFailure) setSimulateFailure(false);
    await onSendMessage(trimmed, shouldFail);
  };

  const renderBlock = (block: StructuredBlock, idx: number) => {
    if (block.type === "validation_summary") {
      const d = block.data;
      return (
        <div
          key={idx}
          className="mt-2.5 rounded-lg border border-[#d6e2e4] bg-[#f8fbfb] p-3 text-xs"
        >
          <div className="mb-2 font-semibold text-[#0f343a]">{block.title}</div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded bg-white p-2 border border-[#e3ecef]">
              <div className="text-[10px] text-[#5e787e]">Total</div>
              <div className="font-bold text-[#0f343a]">{d.total_records}</div>
            </div>
            <div className="rounded bg-white p-2 border border-[#e3ecef]">
              <div className="text-[10px] text-[#5e787e]">Valid</div>
              <div className="font-bold text-teal-700">{d.valid_records}</div>
            </div>
            <div className="rounded bg-white p-2 border border-[#e3ecef]">
              <div className="text-[10px] text-[#5e787e]">Invalid</div>
              <div className="font-bold text-rose-700">{d.invalid_records}</div>
            </div>
            <div className="rounded bg-white p-2 border border-[#e3ecef]">
              <div className="text-[10px] text-[#5e787e]">Quality</div>
              <div className="font-bold text-[#0d7c82]">{d.quality_score}%</div>
            </div>
          </div>
        </div>
      );
    }

    if (block.type === "error_table") {
      const cols: string[] = block.data.columns || [];
      const rows: Record<string, any>[] = block.data.rows || [];
      return (
        <div
          key={idx}
          className="mt-2.5 overflow-hidden rounded-lg border border-[#d6e2e4] bg-white text-xs"
        >
          <div className="border-b border-[#e5eef0] bg-[#f4f8f8] px-3 py-1.5 font-semibold text-[#0f343a]">
            {block.title}
          </div>
          <div className="max-h-48 overflow-auto">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-[#f9fcfc] text-[#4a666c]">
                <tr>
                  {cols.map((c) => (
                    <th key={c} className="border-b border-[#e5eef0] px-2.5 py-1.5 font-semibold">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef4f5]">
                {rows.map((r, rIdx) => (
                  <tr key={rIdx}>
                    {cols.map((c) => (
                      <td key={c} className="px-2.5 py-1.5 text-[#1d393f]">
                        {String(r[c] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (block.type === "correction_card") {
      const p = block.data;
      const state = proposalStates[p.proposal_id] || p.status || "pending";
      const isPending = state === "pending";
      const isLoading = state === "loading";

      return (
        <div
          key={idx}
          className="mt-2.5 rounded-xl border border-[#b9d4d8] bg-[#f6fbfb] p-3.5 text-xs shadow-sm"
        >
          <div className="flex items-center justify-between">
            <div className="font-semibold text-[#0f343a]">
              Proposed correction · Rule {p.rule_id}
            </div>
            <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] text-[#4a666c] border border-[#d6e2e4]">
              Record {p.record_id}
            </span>
          </div>
          <div className="mt-2 space-y-1 text-[#1d393f]">
            <div>
              Field: <code className="rounded bg-white px-1.5 py-0.5">{p.field}</code>
            </div>
            <div>
              Current {p.field}:{" "}
              <span className="font-mono font-medium text-rose-700">
                {p.old_value || "(empty)"}
              </span>
            </div>
            <div>
              Corrected {p.field}:{" "}
              <span className="font-mono font-semibold text-teal-700">
                {p.new_value}
              </span>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            {isPending || isLoading ? (
              <>
                <button
                  disabled={isLoading}
                  onClick={() => onApproveProposal(p.proposal_id)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#d9ecee] px-3 py-1.5 font-semibold text-[#0f343a] border border-[#9cc4c9] hover:bg-[#c5e2e5] disabled:opacity-50"
                >
                  {isLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Approve
                </button>
                <button
                  disabled={isLoading}
                  onClick={() => onRejectProposal(p.proposal_id)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-semibold text-[#334e54] border border-[#cad9dc] hover:bg-[#f4f8f8] disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                  Reject
                </button>
              </>
            ) : state === "approved" ? (
              <div className="w-full rounded-lg bg-teal-50 border border-teal-200 px-3 py-1.5 text-center font-medium text-teal-800">
                Approved & applied — dataset revalidated
              </div>
            ) : state === "stale" ? (
              <div className="w-full rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-center font-medium text-amber-800">
                Superseded / stale — underlying record changed
              </div>
            ) : (
              <div className="w-full rounded-lg bg-slate-100 border border-slate-200 px-3 py-1.5 text-center font-medium text-slate-600">
                Rejected — dataset left unchanged
              </div>
            )}
          </div>
        </div>
      );
    }

    if (block.type === "manual_review_notice") {
      const p = block.data;
      return (
        <div
          key={idx}
          className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
            {block.title}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed">{p.rationale}</p>
        </div>
      );
    }

    if (block.type === "tool_error") {
      return (
        <div
          key={idx}
          className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 text-rose-700" />
            {block.title}
          </div>
          <p className="mt-1 font-mono text-[11px]">{block.data.error}</p>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#d6e2e4] bg-white shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#e5eef0] px-4 py-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#0d7c82]" />
          <h2 className="text-base font-semibold text-[#0f343a]">
            AI Assistant
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {sessions.length > 1 && (
            <select
              value={activeSession?.session_id || ""}
              onChange={(e) => onSelectSession(e.target.value)}
              className="max-w-[140px] truncate rounded-md border border-[#cad9dc] bg-white px-2 py-1 text-xs text-[#112a2f] focus:border-[#0d7c82] focus:outline-none"
            >
              {sessions.map((s) => (
                <option key={s.session_id} value={s.session_id}>
                  {s.title}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={onNewChat}
            className="inline-flex items-center gap-1 rounded-md border border-[#cad9dc] bg-white px-2.5 py-1 text-xs font-medium text-[#0f343a] hover:bg-[#eef5f6]"
          >
            <Plus className="h-3.5 w-3.5" />
            New chat
          </button>
        </div>
      </div>

      {/* Selected Record Context Pill */}
      {selectedRecord && (
        <div className="flex items-center justify-between border-b border-[#e5eef0] bg-[#edf6f7] px-4 py-2 text-xs">
          <div className="flex items-center gap-2 text-[#0f343a]">
            <span className="font-semibold">Context:</span>
            <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] border border-[#c5dce0]">
              Record {selectedRecord.record_id} (
              {selectedRecord.record.invoice_id || "missing ID"})
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                selectedRecord.is_valid
                  ? "bg-teal-100 text-teal-800"
                  : "bg-rose-100 text-rose-800"
              }`}
            >
              {selectedRecord.is_valid
                ? "Valid"
                : `${selectedRecord.errors.length} error(s)`}
            </span>
          </div>
          <button
            onClick={onClearSelectedRecord}
            className="text-[#4a666c] hover:text-[#0f343a]"
            title="Clear record context"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
        {(!activeSession || activeSession.messages.length === 0) && !isStreaming && (
          <div className="space-y-3 py-4">
            <p className="text-xs text-[#547076]">
              Ask about dataset quality, inspect why a record failed, or request an
              approval-gated correction. Select any row on the left to attach it as
              chat context.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => onSendMessage(prompt)}
                  className="rounded-lg border border-[#d6e2e4] bg-[#f8fbfb] px-2.5 py-1.5 text-left text-xs text-[#0f343a] hover:border-[#0d7c82] hover:bg-[#eaf4f5]"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeSession?.messages.map((msg: ChatMessage) => (
          <div
            key={msg.message_id}
            className={`flex flex-col ${
              msg.role === "user" ? "items-end" : "items-start"
            }`}
          >
            {msg.role === "user" ? (
              <div className="max-w-[90%] rounded-xl border border-[#cde0e3] bg-[#e6f1f2] px-3.5 py-2 text-xs text-[#0f343a]">
                {msg.content}
              </div>
            ) : (
              <div className="w-full rounded-xl border border-[#e3ecef] bg-white px-3.5 py-2.5 text-xs text-[#1d393f]">
                {msg.agent_name && (
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#5e787e]">
                    <span className="rounded bg-[#eef5f6] px-1.5 py-0.5 font-semibold text-[#0f343a]">
                      {msg.agent_name}
                    </span>
                    {msg.tools_used.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-0.5 rounded bg-[#f4f8f8] px-1.5 py-0.5 font-mono text-[#4a666c]"
                      >
                        <Wrench className="h-2.5 w-2.5" />
                        {t}
                      </span>
                    ))}
                  </div>
                )}
                <div className="markdown-body">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {msg.content}
                  </ReactMarkdown>
                </div>
                {msg.structured_blocks.map((block, bIdx) =>
                  renderBlock(block, bIdx)
                )}
              </div>
            )}
          </div>
        ))}

        {isStreaming && (
          <div className="w-full rounded-xl border border-[#d6e2e4] bg-[#fafdfd] px-3.5 py-2.5 text-xs text-[#1d393f]">
            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] text-[#5e787e]">
              <Loader2 className="h-3 w-3 animate-spin text-[#0d7c82]" />
              <span className="font-semibold text-[#0f343a]">
                {streamingMeta?.agent_name || "Routing query..."}
              </span>
            </div>
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {streamingText || "Analyzing dataset..."}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {chatError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {chatError}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-[#e5eef0] p-3 space-y-2"
      >
        <div className="flex items-center gap-2 rounded-xl border border-[#cad9dc] bg-[#f8fbfb] px-3 py-1.5 focus-within:border-[#0d7c82] focus-within:bg-white">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your data..."
            disabled={isStreaming}
            className="flex-1 bg-transparent text-xs text-[#112a2f] placeholder:text-[#7c9499] focus:outline-none"
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#0f343a] text-white hover:bg-[#155e63] disabled:opacity-40"
            title="Send message"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[#5e787e]">
          <span>Deterministic validation · Human approval enforced</span>
          <label className="inline-flex cursor-pointer items-center gap-1 select-none hover:text-[#0f343a]">
            <input
              type="checkbox"
              checked={simulateFailure}
              onChange={(e) => setSimulateFailure(e.target.checked)}
              className="rounded border-[#cad9dc]"
            />
            <Bug className="h-3 w-3" />
            Simulate tool failure
          </label>
        </div>
      </form>
    </div>
  );
};
