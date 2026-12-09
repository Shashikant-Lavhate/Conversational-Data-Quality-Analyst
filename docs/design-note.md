# Design Note — Conversational Data Quality Analyst

## 1. Architecture & Intent Routing

The app pairs a **React/TypeScript** frontend (`frontend/`) with a **FastAPI/Python** backend (`backend/`) over REST and Server-Sent Events (`POST /api/chat/stream`). All validation, `Decimal` arithmetic, and approval gates run deterministically in Python rather than in an LLM.

`route_intent` (`backend/app/agents.py`) classifies chat prompts via ordered deterministic keyword/regex precedence — **prompt-injection guard → rejection/approval follow-up → correction proposal → exception analysis → reporting → summary/exploration → validation/rule ID → exploration → unknown** — dispatching to:

- **`SecurityGuardRouter`**: Blocks direct prompt-injection prompts before any tool runs.
- **`DataExplorerAgent`** (`exploration`, `reporting`): Runs `retrieve_records_tool` and `validate_records_tool` for summaries, invalid records, and rule error breakdowns.
- **`ValidationAnalystAgent`** (`validation`, `exception_analysis`): Lists violations, filters by rule ID, or explains record failures with rule citations and blocked-rule reasons.
- **`RemediationAgent`** (`correction_proposal`, `approval_followup`, `rejection_followup`): Calls `propose_correction_tool` / `validate_records_tool` to produce correction cards or manual-review notices and handle multi-turn follow-ups without bypassing approval.
- **`IntentRouter` (`unknown`)**: Guides out-of-scope prompts without fabricating data.

Target records resolve in priority order: explicit `INV-<digits>` / `record <id>` → UI `selected_record_id` → `session.last_discussed_record_id`. With `LLM_API_KEY` unset (default), responses are 100% deterministic (`llm_used: false`); if configured, an optional OpenAI-compatible call polishes Markdown phrasing only and falls back automatically on API error (`llm_fallback: true`). Tool failures (`ToolExecutionError`) stream as `tool_error` blocks with zero data mutation.

## 2. Frontend UI State & Dashboard Synchronization

`frontend/src/App.tsx` centralizes React state across three views (**Dashboard**, **Invoice records**, **AI workspace**), backed by live API endpoints:

- **Filters & Drill-Down**: `analytics` (`GET /api/analytics`) uses dashboard filters (`dashStatus`, `dashCurrency`, `dashRule`), while `records` (`GET /api/records`) uses `gridFilters` (`status`, `currency`, `rule_id`, `payment_status`, `search`). Clicking any Recharts chart segment calls `handleDrillDown`, applying `gridFilters` and switching to the workspace grid.
- **Sessions, History & Streaming**: Independent `ChatSession` objects live in `sessions[]` (`activeSessionId`). Sending a message appends an optimistic user message and streams SSE `meta`, `token`, `structured`, and `done` events via `isStreaming`, `streamingText`, and `streamingMeta` before committing the final message and inline cards (`validation_summary`, `error_table`, `correction_card`, `manual_review_notice`, `tool_error`). Row selection sets `selectedRecordId` as live chat context and opens `RecordDetailDrawer`.
- **Proposals, Loading & Refresh**: `proposalStates` (`pending` | `loading` | `approved` | `rejected` | `stale`) prevents duplicate submissions and reflects `409` stale conflicts. `loadingAnalytics`, `loadingRecords`, `errorMsg`, `chatError`, and `toast` banners manage loading/empty/error states. Approvals, CSV uploads, and resets run `Promise.all([loadAnalytics(), loadRecords()])` (uploads/resets also clear `selectedRecordId` and `proposalStates`) to keep KPIs, charts, quality-trend snapshots, and grid badges synchronized.

## 3. Deterministic Validation Engine (R01–R10)

`backend/app/validator.py` evaluates every row into a `RecordValidationResult` with separate `errors`, `blocked_rules`, and `security_warnings` lists using `Decimal` (`ROUND_HALF_UP`, 2dp) and per-issue `auto_fixable` / `expected_value` / `manual_review_reason` metadata:

- **R01**: Unique positive integer `record_id`, `^INV-\d+$`, `^CUST-\d{3}$`; flags **every member** of duplicate `invoice_id` or `record_id` groups.
- **R02–R05, R09**: Real `YYYY-MM-DD` dates (`due_date >= invoice_date`), uppercase `INR`/`USD`/`EUR` (unambiguous case/whitespace normalization is auto-fixable), positive integer `quantity`, positive 2dp `unit_price`, `[0, 1]` `tax_rate`, and `PAID`/`UNPAID`/`PARTIAL`.
- **R06–R08**: Non-negative, ≤2dp `subtotal`, `tax_amount`, and `total_amount` checked against calculated values (`qty × unit_price`, `calc_subtotal × tax_rate`, `calc_subtotal + calc_tax`). Invalid `R04` blocks `R06–R08`; invalid `R05` blocks `R07–R08` while `R06` still runs.
- **R10**: Prompt-injection text in `notes` emits `security_warning` items excluded from `is_valid`, quality score, and exception counts. On `data/invoices.csv` (100 rows): **81 valid**, **19 invalid** (**81.0%**), **19 unresolved exceptions** (5 auto-fixable, 14 manual review), **1 `R10` warning** (record `190`, valid).

## 4. Server-Side Approval Enforcement

Mutations are enforced exclusively server-side (`backend/app/store.py`, `backend/app/main.py`):

1. **Non-Mutating Proposals**: `propose_correction_tool` creates server-stored `CorrectionProposal` entries (`dataset_version`, `row_index`, `old_value`, `new_value`) without touching `store.records`. Ambiguous/missing source inputs, duplicates, and invalid dates are flagged `requires_manual_review = True` and blocked from auto-approval (`400`).
2. **Strict Write Gate**: Free-text chat (`"Apply it"`) never writes, and client-supplied approval flags/values are ignored. Writes execute solely via `POST /api/corrections/{proposal_id}/approve` (`apply_correction_tool`), checking existence (`404`), blocking replay/rejected proposals (`409`), verifying `dataset_version`, confirming the field still holds `old_value`, and re-verifying the rule still expects `new_value`.
3. **Revalidation, Concurrency & Rejection**: Approval applies `new_value`, marks sibling pending proposals for the same `(row_index, field)` as `stale`, revalidates the dataset, increments `resolved_exceptions` by the resolved error delta, and appends a real `QualitySnapshot`. Rejection (`POST /api/corrections/{proposal_id}/reject`) marks the proposal `rejected` (`409` on replay/post-approval) without modifying data. CSV upload/reset increments `dataset_version`, clears proposals, and resets stale session pointers.
