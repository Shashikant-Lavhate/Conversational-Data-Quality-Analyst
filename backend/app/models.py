from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class RuleDefinition(BaseModel):
    rule_id: str
    name: str
    category: str
    description: str
    auto_fixable_policy: str


class ValidationIssue(BaseModel):
    rule_id: str
    rule_name: str
    field: str
    severity: Literal["error", "blocked", "security_warning"]
    message: str
    current_value: str | None = None
    expected_value: str | None = None
    auto_fixable: bool = False
    manual_review_reason: str | None = None


class RecordValidationResult(BaseModel):
    row_index: int
    record_id: str
    record: dict[str, str]
    is_valid: bool
    errors: list[ValidationIssue] = Field(default_factory=list)
    blocked_rules: list[ValidationIssue] = Field(default_factory=list)
    security_warnings: list[ValidationIssue] = Field(default_factory=list)


class DatasetSummary(BaseModel):
    dataset_name: str
    total_records: int
    valid_records: int
    invalid_records: int
    quality_score: float
    resolved_exceptions: int
    unresolved_exceptions: int
    security_warnings_count: int
    auto_fixable_count: int
    manual_review_count: int


class ChartDatum(BaseModel):
    label: str
    key: str
    count: int
    filter_type: str | None = None
    filter_value: str | None = None


class QualitySnapshot(BaseModel):
    timestamp: str
    label: str
    quality_score: float
    valid_records: int
    invalid_records: int


class AnalyticsResponse(BaseModel):
    summary: DatasetSummary
    filtered_total: int
    filtered_valid: int
    filtered_invalid: int
    validation_status: list[ChartDatum]
    errors_by_rule: list[ChartDatum]
    invoices_by_currency: list[ChartDatum]
    payment_status: list[ChartDatum]
    quality_history: list[QualitySnapshot]
    available_currencies: list[str]
    available_rules: list[str]


class CorrectionProposal(BaseModel):
    proposal_id: str
    dataset_version: int = 1
    row_index: int = 0
    record_id: str
    invoice_id: str
    rule_id: str
    rule_name: str
    field: str
    old_value: str
    new_value: str | None = None
    rationale: str
    requires_manual_review: bool = False
    status: Literal["pending", "approved", "rejected", "manual_review", "stale"] = "pending"
    created_at: str
    resolved_at: str | None = None


class StructuredBlock(BaseModel):
    type: Literal[
        "validation_summary",
        "error_table",
        "correction_card",
        "manual_review_notice",
        "tool_error",
    ]
    title: str
    data: dict[str, Any]


class ChatMessage(BaseModel):
    message_id: str
    role: Literal["user", "assistant"]
    content: str
    timestamp: str
    agent_name: str | None = None
    intent: str | None = None
    tools_used: list[str] = Field(default_factory=list)
    llm_used: bool = False
    llm_fallback: bool = False
    structured_blocks: list[StructuredBlock] = Field(default_factory=list)
    selected_record_id: str | None = None


class ChatSession(BaseModel):
    session_id: str
    title: str
    created_at: str
    updated_at: str
    selected_record_id: str | None = None
    last_discussed_record_id: str | None = None
    last_proposal_id: str | None = None
    messages: list[ChatMessage] = Field(default_factory=list)


class ChatRequest(BaseModel):
    session_id: str
    message: str
    selected_record_id: str | None = None
    simulate_tool_failure: bool = False


class ApprovalActionResponse(BaseModel):
    proposal: CorrectionProposal
    updated_record: RecordValidationResult | None = None
    summary: DatasetSummary
    message: str
