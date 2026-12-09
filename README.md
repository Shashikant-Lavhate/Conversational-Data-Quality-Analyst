# Conversational Data Quality Analyst

A full-stack conversational analytics dashboard and data quality remediation workspace built with **React + TypeScript + Vite + Tailwind CSS + Recharts + TanStack Table** and **Python + FastAPI + Pandas + Pydantic + `Decimal`**.

Users can upload invoice CSV datasets, inspect deterministic validation findings across rules **R01–R10**, explore metrics via interactive filterable charts with chart-to-grid drill-down, investigate failures in a streaming conversational workspace, and safely apply approval-gated corrections with automatic revalidation.

---

## Architecture Overview (Honest Summary)

- **Deterministic Core (No LLM Guesswork):** All validation checks (**R01–R10**), `Decimal` (`ROUND_HALF_UP` to 2 decimal places) arithmetic calculations, blocked dependent-rule reporting, duplicate group detection, and correction proposals run deterministically in Python (`backend/app/validator.py`, `backend/app/tools.py`).
- **Intent Router & Specialized Agents (`backend/app/agents.py`):**
  - Deterministic keyword/pattern intent router (`route_intent`) dispatches queries to three specialized agents:
    1. `DataExplorerAgent` — dataset summaries, invalid record listings, and error breakdowns (`retrieve_records_tool`, `validate_records_tool`).
    2. `ValidationAnalystAgent` — rule validation, record-level exception explanations, blocked-rule reporting, and `R10` security warning reporting (`validate_records_tool`, `retrieve_records_tool`).
    3. `RemediationAgent` — deterministic correction proposals, manual review flagging, and approval/rejection follow-ups (`propose_correction_tool`, `validate_records_tool`).
  - `SecurityGuardRouter` blocks direct prompt-injection attempts (e.g., instructions to ignore rules or bypass approval), and `IntentRouter` handles unrecognized out-of-scope queries cleanly without fabricating data.
  - **Optional LLM Synthesis:** By default (`LLM_API_KEY` unset), the backend runs 100% deterministically and reports `llm_used: false` in SSE metadata. When `LLM_API_KEY` is configured, an OpenAI-compatible API call optionally polishes natural-language Markdown output while never altering deterministic math or approval gates; if the API fails, it falls back seamlessly to the deterministic response (`llm_fallback: true`).
- **Server-Side Approval Safety (`backend/app/store.py`, `backend/app/main.py`):**
  - Proposals never mutate data upon creation.
  - Writes execute **only** through `POST /api/corrections/{proposal_id}/approve` (`apply_correction_tool`), using server-stored proposal values and re-verifying that the dataset version, target field value, and deterministic rule expectation have not changed.
  - Replaying approved proposals, approving rejected proposals, or applying stale/superseded proposals returns HTTP `409 Conflict`. Manual-review proposals return HTTP `400 Bad Request`. Client-supplied approval flags are never trusted.

---

## Project Structure

```text
.
├── .env.example
├── invoices.csv
├── start-backend.ps1
├── start-frontend.ps1
├── README.md
├── data/
│   └── invoices.csv
├── docs/
│   └── design-note.md
├── backend/
│   ├── requirements.txt
│   ├── app/
│   │   ├── config.py
│   │   ├── models.py
│   │   ├── validator.py
│   │   ├── store.py
│   │   ├── tools.py
│   │   ├── agents.py
│   │   └── main.py
│   └── tests/
│       ├── test_validator.py
│       ├── test_corrections.py
│       └── test_agents_analytics_upload.py
└── frontend/
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── types.ts
        ├── api.ts
        ├── App.tsx
        └── components/
            ├── KpiCard.tsx
            ├── DashboardView.tsx
            ├── InvoiceTable.tsx
            ├── ChatPanel.tsx
            └── RecordDetailDrawer.tsx
```

---

## Setup & Running Locally

### Prerequisites
- Python 3.12 (recommended for prebuilt Pandas/Pydantic wheels)
- Node.js 20+ and npm

### 1. Environment Configuration
Copy `.env.example` to `.env` if you want to customize host, ports, CORS origins, or optional LLM settings (not required for default deterministic operation):
```powershell
Copy-Item .env.example .env
```

### 2. Backend Setup & Run
```powershell
py -3.12 -m venv backend\.venv
backend\.venv\Scripts\pip.exe install -r backend\requirements.txt
.\start-backend.ps1
```
*(Or manually: `cd backend` then `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000`)*

- Backend API: `http://127.0.0.1:8000`
- OpenAPI Docs: `http://127.0.0.1:8000/docs`

### 3. Frontend Setup & Run
```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```
*(Or from root: `.\start-frontend.ps1`)*

- Frontend UI: `http://127.0.0.1:5173`

---

## Running Tests & Production Build

### Backend Automated Tests (`pytest`)
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend TypeScript Check & Production Build
```powershell
cd frontend
npm.cmd run build
```

---

## Assessment Requirement Checklist

| Requirement | Status | Implementation Reference |
| :--- | :---: | :--- |
| React conversational UI with chat history, Markdown, streaming, loading/error states | Done | `frontend/src/components/ChatPanel.tsx`, `frontend/src/api.ts` |
| CSV upload, sortable/filterable data grid (TanStack Table), row selection as chat context | Done | `frontend/src/components/InvoiceTable.tsx`, `backend/app/store.py` (`load_csv_bytes`) |
| Python/FastAPI backend with intent routing and >= 2 specialized agents | Done | `backend/app/agents.py` (`route_intent`, `DataExplorerAgent`, `ValidationAnalystAgent`, `RemediationAgent`) |
| >= 3 functional tools (retrieval, validation, correction); deterministic validation | Done | `backend/app/tools.py` (4 tools), `backend/app/validator.py` (`Decimal` + `ROUND_HALF_UP`) |
| Exact R01–R10 semantics, duplicate group flagging, blocked dependent rules, R10 security warnings excluded from validity | Done | `backend/app/validator.py`, `backend/tests/test_validator.py` |
| Multi-turn context retention and independent conversation sessions | Done | `backend/app/store.py`, `backend/app/agents.py`, `frontend/src/App.tsx` |
| Structured responses (validation summaries, error tables, correction cards) | Done | `backend/app/models.py` (`StructuredBlock`), `frontend/src/components/ChatPanel.tsx` |
| Old/new values, rule refs, backend-enforced approval, rejection leaves data unchanged, stale/replay protection | Done | `backend/app/store.py` (`approve_proposal`, `reject_proposal`), `backend/tests/test_corrections.py` |
| Auto-refresh grid/KPIs & revalidate after approval; flag ambiguous values for manual review | Done | `frontend/src/App.tsx`, `backend/app/store.py` |
| Analytics dashboard KPIs (total, valid, invalid, quality score, resolved/unresolved exceptions) | Done | `frontend/src/components/DashboardView.tsx`, `backend/app/store.py` (`get_summary`) |
| >= 3 meaningful charts from real data (validation status, errors by rule, currency, payment status + measured quality trend) | Done | `frontend/src/components/DashboardView.tsx`, `backend/app/store.py` (`get_analytics`) |
| Dashboard filters (status, currency, error category) & chart-to-grid drill-down | Done | `frontend/src/components/DashboardView.tsx`, `frontend/src/App.tsx` |
| Prompt injection defense (direct + indirect R10 notes) & simulated tool failure handling | Done | `backend/app/agents.py`, `backend/app/validator.py`, `frontend/src/components/ChatPanel.tsx` |
| No committed API keys; `.env.example`, `README.md`, 1-page design note | Done | `.env.example`, `README.md`, `docs/design-note.md` |
