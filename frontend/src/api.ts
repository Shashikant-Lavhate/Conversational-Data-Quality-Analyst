import type {
  AnalyticsResponse,
  ApprovalActionResponse,
  ChatMessage,
  ChatSession,
  DatasetSummary,
  RecordValidationResult,
  StructuredBlock,
} from "./types";

const API_BASE =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") || "http://127.0.0.1:8000";

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export async function fetchAnalytics(params?: {
  status?: string;
  currency?: string;
  error_category?: string;
}): Promise<AnalyticsResponse> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.currency) qs.set("currency", params.currency);
  if (params?.error_category) qs.set("error_category", params.error_category);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetch(`${API_BASE}/api/analytics${suffix}`);
  return handleJson<AnalyticsResponse>(res);
}

export async function fetchRecords(params?: {
  status?: string;
  currency?: string;
  rule_id?: string;
  payment_status?: string;
  search?: string;
}): Promise<RecordValidationResult[]> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.currency) qs.set("currency", params.currency);
  if (params?.rule_id) qs.set("rule_id", params.rule_id);
  if (params?.payment_status) qs.set("payment_status", params.payment_status);
  if (params?.search) qs.set("search", params.search);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetch(`${API_BASE}/api/records${suffix}`);
  return handleJson<RecordValidationResult[]>(res);
}

export async function uploadCsv(file: File): Promise<DatasetSummary> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/api/dataset/upload`, {
    method: "POST",
    body: form,
  });
  return handleJson<DatasetSummary>(res);
}

export async function resetDataset(): Promise<DatasetSummary> {
  const res = await fetch(`${API_BASE}/api/dataset/reset`, {
    method: "POST",
  });
  return handleJson<DatasetSummary>(res);
}

export async function listSessions(): Promise<ChatSession[]> {
  const res = await fetch(`${API_BASE}/api/sessions`);
  return handleJson<ChatSession[]>(res);
}

export async function createSession(): Promise<ChatSession> {
  const res = await fetch(`${API_BASE}/api/sessions`, { method: "POST" });
  return handleJson<ChatSession>(res);
}

export async function approveProposal(
  proposalId: string
): Promise<ApprovalActionResponse> {
  const res = await fetch(`${API_BASE}/api/corrections/${proposalId}/approve`, {
    method: "POST",
  });
  return handleJson<ApprovalActionResponse>(res);
}

export async function rejectProposal(
  proposalId: string
): Promise<ApprovalActionResponse> {
  const res = await fetch(`${API_BASE}/api/corrections/${proposalId}/reject`, {
    method: "POST",
  });
  return handleJson<ApprovalActionResponse>(res);
}

export interface StreamCallbacks {
  onMeta: (meta: {
    agent_name: string;
    intent: string;
    tools_used: string[];
    session_id: string;
  }) => void;
  onToken: (delta: string) => void;
  onStructured: (block: StructuredBlock) => void;
  onDone: (payload: { message: ChatMessage; session_title: string }) => void;
}

export async function streamChat(
  payload: {
    session_id: string;
    message: string;
    selected_record_id?: string | null;
    simulate_tool_failure?: boolean;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    let detail = `Chat stream failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) detail = String(errBody.detail);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      const lines = part.split("\n");
      let eventType = "";
      let dataStr = "";
      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);
      if (eventType === "meta") callbacks.onMeta(parsed);
      else if (eventType === "token") callbacks.onToken(parsed.delta || "");
      else if (eventType === "structured") callbacks.onStructured(parsed);
      else if (eventType === "done") callbacks.onDone(parsed);
    }
  }
}
