# Design Note — Conversational Data Quality Analyst

## 1. Architecture & Intent Routing

The application uses a decoupled **React/TypeScript** frontend (`frontend/`) and **FastAPI/Python** backend (`backend/`) communicating over REST and Server-Sent Events (SSE). Rather than delegating financial validation or state mutations to an LLM, all rule evaluation, arithmetic, and approval checks run deterministically in Python.

Incoming chat requests (`POST /api/chat/stream`) pass through a deterministic intent router (`route_intent` in `backend/app/agents.py`) that classifies queries before dispatching to specialized agents:

- **`SecurityGuardRouter`**: Intercepts direct prompt-injection attempts (e.g., instructions to ignore rules or bypass approval) before any tool executes.
- **`DataExplorerAgent`** (`exploration`, `reporting`): Invokes `retrieve_records_tool` and `validate_records_tool` to return grounded dataset summaries, invalid record tables, and rule-level error breakdowns.
- **`ValidationAnalystAgent`** (`validation`, `exception_analysis`): Invokes `validate_records_tool` and `retrieve_records_tool` to list rule violations, filter by rule ID, or explain individual record failures with exact rule citations and blocked-rule reasoning.
- **`RemediationAgent`** (`correction_proposal`, `approval_followup`, `rejection_followup`): Invokes `propose_correction_tool` to generate deterministic correction cards or manual-review notices, and handles multi-turn approval/rejection follow-ups without bypassing the approval gate.
- **`IntentRouter` (`unknown`)**: Handles out-of-scope prompts gracefully without fabricating metrics.

When `LLM_API_KEY` is unset (default), responses are 100% deterministic (`llm_used: false`). If configured, an optional OpenAI-compatible call polishes Markdown phrasing only and falls back automatically to the deterministic output on any API failure (`llm_fallback: true`). Tool failures (`ToolExecutionError`) are caught and streamed as structured `tool_error` cards with zero data mutation.

## 2. Deterministic Validation Engine (R01–R10)

`backend/app/validator.py` implements the authoritative invoice specification using Python `Decimal` arithmetic with `ROUND_HALF_UP` to 2 decimal places:

- **Identifiers (`R01`)**: Validates unique positive integer `record_id`, `^INV-\d+$` format, `^CUST-\d{3}$` format, and flags **every member** of a duplicate `invoice_id` or `record_id` group.
- **Dates, Currency, Numeric Inputs, Payment Status (`R02`–`R05`, `R09`)**: Validates real calendar dates (`YYYY-MM-DD`, `due_date >= invoice_date`), uppercase currencies (`INR`, `USD`, `EUR` with unambiguous case/whitespace normalization flagged as auto-fixable), positive integer `quantity`, positive 2dp `unit_price`, inclusive `[0, 1]` `tax_rate`, and accepted payment statuses (`PAID`, `UNPAID`, `PARTIAL`).
- **Dependent Arithmetic & Blocking (`R06`–`R08`)**: Enforces non-negative, at-most-2dp derived amounts (`subtotal`, `tax_amount`, `total_amount`). When `R04` fails, `R06`/`R07`/`R08` are reported as **blocked** rather than evaluated; when `R05` fails, `R07`/`R08` are reported as **blocked**.
- **Untrusted Notes (`R10`)**: Prompt-injection patterns in `notes` are flagged as `security_warning` items and strictly excluded from invoice validity (`is_valid`), quality score, and exception counts.

On the bundled 100-row `data/invoices.csv`, validation deterministically yields **81 valid**, **19 invalid** (**81.0%** quality score), **19 unresolved exceptions** (5 auto-fixable, 14 manual review), and **1 `R10` security warning** (record `190`, valid).

## 3. Approval Safety & Write Enforcement

Data mutations are strictly server-gated in `backend/app/store.py` and `backend/app/main.py`:

1. Creating a proposal (`propose_correction_tool`) never modifies `store.records`. Ambiguous/missing source values, duplicates, and invalid dates are flagged `requires_manual_review = True` and rejected with HTTP `400` if auto-approval is attempted.
2. Free-text chat messages (including `"Apply it"`) cannot write to the dataset; the backend ignores any client-supplied approval flags or values.
3. Writes occur exclusively via `POST /api/corrections/{proposal_id}/approve` (`apply_correction_tool`), which verifies proposal existence (`404`), checks status against replay/rejection (`409`), verifies `dataset_version`, confirms the target field still holds `old_value`, and re-verifies the deterministic rule still expects `new_value` before writing.
4. Upon approval, sibling concurrent pending proposals for the same `(row_index, field)` are marked `stale`, the dataset is revalidated, `resolved_exceptions` is incremented by the actual resolved error delta, and a real `QualitySnapshot` is appended. Rejection (`POST /api/corrections/{proposal_id}/reject`) marks the proposal `rejected` and leaves the dataset untouched.

## 4. Frontend State & Analytics Synchronization

`frontend/src/App.tsx` coordinates three views (**Dashboard**, **Invoice records**, **AI workspace**) backed by real-time API queries:

- **Dashboard**: Fetches filtered analytics (`GET /api/analytics?status=...&currency=...&error_category=...`), renders 5 KPI cards + 4 interactive Recharts visualizations (`Validation status`, `Errors by rule`, `Invoices by currency`, `Payment status`) + real measured quality-improvement snapshots. Clicking any chart segment drills directly into the filtered TanStack Table in the workspace.
- **Workspace & Sessions**: Maintains independent backend-stored `ChatSession` instances (`session_id`, `selected_record_id`, `last_discussed_record_id`, `last_proposal_id`). Selecting a table row attaches it as live chat context. Clicking **Approve** on an inline correction card triggers backend approval/revalidation and immediately refreshes both `loadAnalytics()` and `loadRecords()` so KPIs, charts, and table badges stay synchronized.
