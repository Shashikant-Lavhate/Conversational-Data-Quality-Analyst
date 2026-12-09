export interface ValidationIssue {
  rule_id: string;
  rule_name: string;
  field: string;
  severity: "error" | "blocked" | "security_warning";
  message: string;
  current_value?: string | null;
  expected_value?: string | null;
  auto_fixable: boolean;
  manual_review_reason?: string | null;
}

export interface RecordValidationResult {
  row_index: number;
  record_id: string;
  record: Record<string, string>;
  is_valid: boolean;
  errors: ValidationIssue[];
  blocked_rules: ValidationIssue[];
  security_warnings: ValidationIssue[];
}

export interface DatasetSummary {
  dataset_name: string;
  total_records: number;
  valid_records: number;
  invalid_records: number;
  quality_score: number;
  resolved_exceptions: number;
  unresolved_exceptions: number;
  security_warnings_count: number;
  auto_fixable_count: number;
  manual_review_count: number;
}

export interface ChartDatum {
  label: string;
  key: string;
  count: number;
  filter_type?: string | null;
  filter_value?: string | null;
}

export interface QualitySnapshot {
  timestamp: string;
  label: string;
  quality_score: number;
  valid_records: number;
  invalid_records: number;
}

export interface AnalyticsResponse {
  summary: DatasetSummary;
  filtered_total: number;
  filtered_valid: number;
  filtered_invalid: number;
  validation_status: ChartDatum[];
  errors_by_rule: ChartDatum[];
  invoices_by_currency: ChartDatum[];
  payment_status: ChartDatum[];
  quality_history: QualitySnapshot[];
  available_currencies: string[];
  available_rules: string[];
}

export interface CorrectionProposal {
  proposal_id: string;
  record_id: string;
  invoice_id: string;
  rule_id: string;
  rule_name: string;
  field: string;
  old_value: string;
  new_value?: string | null;
  rationale: string;
  requires_manual_review: boolean;
  status: "pending" | "approved" | "rejected" | "manual_review" | "stale";
  created_at: string;
  resolved_at?: string | null;
}

export interface StructuredBlock {
  type:
    | "validation_summary"
    | "error_table"
    | "correction_card"
    | "manual_review_notice"
    | "tool_error";
  title: string;
  data: Record<string, any>;
}

export interface ChatMessage {
  message_id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  agent_name?: string | null;
  intent?: string | null;
  tools_used: string[];
  structured_blocks: StructuredBlock[];
  selected_record_id?: string | null;
}

export interface ChatSession {
  session_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  selected_record_id?: string | null;
  last_discussed_record_id?: string | null;
  last_proposal_id?: string | null;
  messages: ChatMessage[];
}

export interface ApprovalActionResponse {
  proposal: CorrectionProposal;
  updated_record?: RecordValidationResult | null;
  summary: DatasetSummary;
  message: string;
}

export interface GridFilters {
  status: string;
  currency: string;
  rule_id: string;
  payment_status: string;
  search: string;
}
