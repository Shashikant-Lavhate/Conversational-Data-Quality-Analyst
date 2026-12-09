import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Table2,
  MessageSquareText,
  Upload,
  RotateCcw,
} from "lucide-react";
import {
  approveProposal,
  createSession,
  fetchAnalytics,
  fetchRecords,
  listSessions,
  rejectProposal,
  resetDataset,
  streamChat,
  uploadCsv,
} from "./api";
import type {
  AnalyticsResponse,
  ChatMessage,
  ChatSession,
  GridFilters,
  RecordValidationResult,
  StructuredBlock,
} from "./types";
import { DashboardView } from "./components/DashboardView";
import { InvoiceTable } from "./components/InvoiceTable";
import { ChatPanel } from "./components/ChatPanel";
import { KpiCard } from "./components/KpiCard";
import { RecordDetailDrawer } from "./components/RecordDetailDrawer";

type ActiveTab = "dashboard" | "records" | "workspace";

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [records, setRecords] = useState<RecordValidationResult[]>([]);
  const [loadingAnalytics, setLoadingAnalytics] = useState(true);
  const [loadingRecords, setLoadingRecords] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Dashboard filters
  const [dashStatus, setDashStatus] = useState("");
  const [dashCurrency, setDashCurrency] = useState("");
  const [dashRule, setDashRule] = useState("");

  // Grid filters
  const [gridFilters, setGridFilters] = useState<GridFilters>({
    status: "",
    currency: "",
    rule_id: "",
    payment_status: "",
    search: "",
  });

  // Selected record for chat context / detail inspection
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  // Sessions & chat state
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingMeta, setStreamingMeta] = useState<{
    agent_name: string;
    tools_used: string[];
  } | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [proposalStates, setProposalStates] = useState<
    Record<string, "pending" | "approved" | "rejected" | "stale" | "loading">
  >({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const loadAnalytics = useCallback(async () => {
    setLoadingAnalytics(true);
    setErrorMsg(null);
    try {
      const data = await fetchAnalytics({
        status: dashStatus || undefined,
        currency: dashCurrency || undefined,
        error_category: dashRule || undefined,
      });
      setAnalytics(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoadingAnalytics(false);
    }
  }, [dashStatus, dashCurrency, dashRule]);

  const loadRecords = useCallback(async () => {
    setLoadingRecords(true);
    try {
      const data = await fetchRecords({
        status: gridFilters.status || undefined,
        currency: gridFilters.currency || undefined,
        rule_id: gridFilters.rule_id || undefined,
        payment_status: gridFilters.payment_status || undefined,
        search: gridFilters.search || undefined,
      });
      setRecords(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load records");
    } finally {
      setLoadingRecords(false);
    }
  }, [gridFilters]);

  const initSessions = useCallback(async () => {
    try {
      const existing = await listSessions();
      if (existing.length > 0) {
        setSessions(existing);
        setActiveSessionId(existing[0].session_id);
      } else {
        const created = await createSession();
        setSessions([created]);
        setActiveSessionId(created.session_id);
      }
    } catch {
      // backend might still be starting
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  useEffect(() => {
    initSessions();
  }, [initSessions]);

  const activeSession =
    sessions.find((s) => s.session_id === activeSessionId) || null;
  const selectedRecord =
    records.find((r) => r.record_id === selectedRecordId) || null;

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const summary = await uploadCsv(file);
      setSelectedRecordId(null);
      setProposalStates({});
      await Promise.all([loadAnalytics(), loadRecords()]);
      showToast(
        `Loaded ${summary.dataset_name}: ${summary.total_records} records (${summary.quality_score}% quality)`
      );
    } catch (err) {
      showToast(
        `Upload error: ${err instanceof Error ? err.message : "Invalid CSV"}`
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleResetDataset = async () => {
    try {
      const summary = await resetDataset();
      setSelectedRecordId(null);
      setProposalStates({});
      await Promise.all([loadAnalytics(), loadRecords()]);
      showToast(`Reset to default ${summary.dataset_name}`);
    } catch (err) {
      showToast(
        `Reset failed: ${err instanceof Error ? err.message : "Unknown error"}`
      );
    }
  };

  const handleDrillDown = (filterType: string, filterValue: string) => {
    const next: GridFilters = {
      status: "",
      currency: "",
      rule_id: "",
      payment_status: "",
      search: "",
    };
    if (filterType === "status") next.status = filterValue;
    else if (filterType === "currency") next.currency = filterValue;
    else if (filterType === "rule_id") next.rule_id = filterValue;
    else if (filterType === "payment_status") next.payment_status = filterValue;

    setGridFilters(next);
    setActiveTab("workspace");
  };

  const handleNewChat = async () => {
    try {
      const created = await createSession();
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.session_id);
      setChatError(null);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Failed to create session"
      );
    }
  };

  const handleSendMessage = async (
    text: string,
    simulateToolFailure = false
  ) => {
    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = await createSession();
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.session_id);
      sessionId = created.session_id;
    }

    const tempUserMsg: ChatMessage = {
      message_id: `tmp-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
      tools_used: [],
      structured_blocks: [],
      selected_record_id: selectedRecordId,
    };

    setSessions((prev) =>
      prev.map((s) =>
        s.session_id === sessionId
          ? {
              ...s,
              title:
                s.messages.length === 0
                  ? text.slice(0, 42) + (text.length > 42 ? "..." : "")
                  : s.title,
              messages: [...s.messages, tempUserMsg],
            }
          : s
      )
    );

    setIsStreaming(true);
    setStreamingText("");
    setStreamingMeta(null);
    setChatError(null);

    const streamedBlocks: StructuredBlock[] = [];

    try {
      await streamChat(
        {
          session_id: sessionId,
          message: text,
          selected_record_id: selectedRecordId,
          simulate_tool_failure: simulateToolFailure,
        },
        {
          onMeta: (meta) => {
            setStreamingMeta({
              agent_name: meta.agent_name,
              tools_used: meta.tools_used,
            });
          },
          onToken: (delta) => {
            setStreamingText((prev) => prev + delta);
          },
          onStructured: (block) => {
            streamedBlocks.push(block);
          },
          onDone: ({ message, session_title }) => {
            setSessions((prev) =>
              prev.map((s) =>
                s.session_id === sessionId
                  ? {
                      ...s,
                      title: session_title || s.title,
                      messages: [
                        ...s.messages,
                        {
                          ...message,
                          structured_blocks:
                            message.structured_blocks.length > 0
                              ? message.structured_blocks
                              : streamedBlocks,
                        },
                      ],
                    }
                  : s
              )
            );
          },
        }
      );
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Failed to stream response"
      );
    } finally {
      setIsStreaming(false);
      setStreamingText("");
      setStreamingMeta(null);
    }
  };

  const handleApproveProposal = async (proposalId: string) => {
    setProposalStates((prev) => ({ ...prev, [proposalId]: "loading" }));
    try {
      const res = await approveProposal(proposalId);
      setProposalStates((prev) => ({ ...prev, [proposalId]: "approved" }));
      await Promise.all([loadAnalytics(), loadRecords()]);
      showToast(res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      setProposalStates((prev) => ({
        ...prev,
        [proposalId]: msg.toLowerCase().includes("stale") ? "stale" : "pending",
      }));
      showToast(`Approval failed: ${msg}`);
    }
  };

  const handleRejectProposal = async (proposalId: string) => {
    setProposalStates((prev) => ({ ...prev, [proposalId]: "loading" }));
    try {
      const res = await rejectProposal(proposalId);
      setProposalStates((prev) => ({ ...prev, [proposalId]: "rejected" }));
      showToast(res.message);
    } catch (err) {
      setProposalStates((prev) => ({ ...prev, [proposalId]: "pending" }));
      showToast(
        `Rejection failed: ${err instanceof Error ? err.message : "Unknown error"}`
      );
    }
  };

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
    {
      id: "dashboard",
      label: "Dashboard",
      icon: <LayoutDashboard className="h-4 w-4" />,
    },
    {
      id: "records",
      label: "Invoice records",
      icon: <Table2 className="h-4 w-4" />,
    },
    {
      id: "workspace",
      label: "AI workspace",
      icon: <MessageSquareText className="h-4 w-4" />,
    },
  ];

  const summary = analytics?.summary;

  return (
    <div className="flex min-h-screen flex-col bg-[#f4f8f8]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between bg-[#0f343a] px-5 text-white shadow">
        <div className="flex items-center gap-3">
          <span className="text-base font-bold tracking-tight">
            Data Quality Analyst
          </span>
          {summary && (
            <span className="hidden rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-[#cbe3e6] sm:inline-block">
              {summary.dataset_name} · {summary.quality_score.toFixed(1)}% quality
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleResetDataset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-medium text-[#d7ecee] hover:bg-white/10"
            title="Reset to default sample dataset"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Reset sample</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            onChange={handleUploadCsv}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d7c82] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#14969c]"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload CSV +
          </button>
        </div>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md rounded-xl border border-[#0d7c82] bg-[#0f343a] px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Body Layout */}
      <div className="flex flex-1 flex-col md:flex-row">
        {/* Sidebar */}
        <aside className="w-full border-b border-[#d6e2e4] bg-[#eef5f6]/70 px-3 py-3 md:w-52 md:border-b-0 md:border-r md:py-5">
          <nav className="flex flex-row gap-1 md:flex-col">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                    active
                      ? "bg-white font-semibold text-[#0f343a] shadow-sm ring-1 ring-[#d6e2e4]"
                      : "text-[#3d5a60] hover:bg-white/60 hover:text-[#0f343a]"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1 p-4 md:p-6">
          {activeTab === "dashboard" && (
            <DashboardView
              analytics={analytics}
              loading={loadingAnalytics}
              error={errorMsg}
              statusFilter={dashStatus}
              currencyFilter={dashCurrency}
              ruleFilter={dashRule}
              onStatusFilterChange={setDashStatus}
              onCurrencyFilterChange={setDashCurrency}
              onRuleFilterChange={setDashRule}
              onClearFilters={() => {
                setDashStatus("");
                setDashCurrency("");
                setDashRule("");
              }}
              onDrillDown={handleDrillDown}
            />
          )}

          {activeTab === "records" && (
            <div className="space-y-4">
              {selectedRecord && (
                <RecordDetailDrawer
                  record={selectedRecord}
                  onClose={() => setSelectedRecordId(null)}
                  onAskAi={(rec) => {
                    setSelectedRecordId(rec.record_id);
                    setActiveTab("workspace");
                  }}
                />
              )}
              <div className="h-[calc(100vh-140px)]">
                <InvoiceTable
                  records={records}
                  loading={loadingRecords}
                  selectedRecordId={selectedRecordId}
                  onSelectRecord={(rec) => setSelectedRecordId(rec.record_id)}
                  filters={gridFilters}
                  onFiltersChange={setGridFilters}
                  availableCurrencies={analytics?.available_currencies || []}
                  availableRules={analytics?.available_rules || []}
                />
              </div>
            </div>
          )}

          {activeTab === "workspace" && (
            <div className="space-y-4">
              {/* Top KPI Strip matching ui_reference.png */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <KpiCard
                  label="Total records"
                  value={summary ? summary.total_records : "—"}
                />
                <KpiCard
                  label="Valid records"
                  value={summary ? summary.valid_records : "—"}
                  tone="success"
                />
                <KpiCard
                  label="Invalid records"
                  value={summary ? summary.invalid_records : "—"}
                  tone="danger"
                />
                <KpiCard
                  label="Quality score"
                  value={summary ? `${summary.quality_score.toFixed(1)}%` : "—"}
                  tone="accent"
                />
              </div>

              {/* Split View: Invoice Table + AI Assistant */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="h-[580px] lg:col-span-7">
                  <InvoiceTable
                    records={records}
                    loading={loadingRecords}
                    selectedRecordId={selectedRecordId}
                    onSelectRecord={(rec) => setSelectedRecordId(rec.record_id)}
                    filters={gridFilters}
                    onFiltersChange={setGridFilters}
                    availableCurrencies={analytics?.available_currencies || []}
                    availableRules={analytics?.available_rules || []}
                    compact
                  />
                </div>
                <div className="h-[580px] lg:col-span-5">
                  <ChatPanel
                    sessions={sessions}
                    activeSession={activeSession}
                    selectedRecord={selectedRecord}
                    onClearSelectedRecord={() => setSelectedRecordId(null)}
                    onSelectSession={(id) => setActiveSessionId(id)}
                    onNewChat={handleNewChat}
                    onSendMessage={handleSendMessage}
                    onApproveProposal={handleApproveProposal}
                    onRejectProposal={handleRejectProposal}
                    proposalStates={proposalStates}
                    isStreaming={isStreaming}
                    streamingText={streamingText}
                    streamingMeta={streamingMeta}
                    chatError={chatError}
                  />
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
