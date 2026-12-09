from __future__ import annotations

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .agents import stream_agent_response
from .config import settings
from .models import (
    AnalyticsResponse,
    ApprovalActionResponse,
    ChatRequest,
    ChatSession,
    DatasetSummary,
    RecordValidationResult,
    RuleDefinition,
)
from .store import ProposalConflictError, store
from .tools import apply_correction_tool
from .validator import RULE_CATALOG

app = FastAPI(
    title="Conversational Data Quality Analyst API",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "dataset": store.dataset_name}


@app.get("/api/rules", response_model=list[RuleDefinition])
def get_rules() -> list[RuleDefinition]:
    return RULE_CATALOG


@app.get("/api/summary", response_model=DatasetSummary)
def get_summary() -> DatasetSummary:
    return store.get_summary()


@app.get("/api/analytics", response_model=AnalyticsResponse)
def get_analytics(
    status: str | None = Query(default=None),
    currency: str | None = Query(default=None),
    error_category: str | None = Query(default=None),
) -> AnalyticsResponse:
    return store.get_analytics(
        status=status or None,
        currency=currency or None,
        error_category=error_category or None,
    )


@app.get("/api/records", response_model=list[RecordValidationResult])
def get_records(
    status: str | None = Query(default=None),
    currency: str | None = Query(default=None),
    rule_id: str | None = Query(default=None),
    payment_status: str | None = Query(default=None),
    search: str | None = Query(default=None),
    security_only: bool = Query(default=False),
) -> list[RecordValidationResult]:
    return store.filter_records(
        status=status or None,
        currency=currency or None,
        rule_id=rule_id or None,
        payment_status=payment_status or None,
        search=search or None,
        security_only=security_only,
    )


@app.get("/api/records/{record_id}", response_model=RecordValidationResult)
def get_record(record_id: str) -> RecordValidationResult:
    rec = store.get_record_by_id(record_id)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"Record '{record_id}' not found.")
    return rec


@app.post("/api/dataset/upload", response_model=DatasetSummary)
async def upload_dataset(file: UploadFile = File(...)) -> DatasetSummary:
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Please upload a valid .csv file.")
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")
    try:
        return store.load_csv_bytes(content, file.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not parse CSV: {exc}") from exc


@app.post("/api/dataset/reset", response_model=DatasetSummary)
def reset_dataset() -> DatasetSummary:
    return store.load_default_dataset()


# --- Approval-gated corrections ---
# Server-side enforcement only: no client-supplied approval flags or values are accepted.
@app.post("/api/corrections/{proposal_id}/approve", response_model=ApprovalActionResponse)
def approve_correction(proposal_id: str) -> ApprovalActionResponse:
    try:
        result = apply_correction_tool(proposal_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ProposalConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    proposal = result["proposal"]
    updated = result["updated_record"]
    summary = result["summary"]
    return ApprovalActionResponse(
        proposal=proposal,
        updated_record=updated,
        summary=summary,
        message=(
            f"Approved and applied {proposal.rule_id} fix on record {proposal.record_id}: "
            f"{proposal.field} changed from '{proposal.old_value}' to '{proposal.new_value}'. "
            f"Dataset revalidated (Quality score: {summary.quality_score}%)."
        ),
    )


@app.post("/api/corrections/{proposal_id}/reject", response_model=ApprovalActionResponse)
def reject_correction(proposal_id: str) -> ApprovalActionResponse:
    try:
        proposal = store.reject_proposal(proposal_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ProposalConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    summary = store.get_summary()
    return ApprovalActionResponse(
        proposal=proposal,
        updated_record=store.get_record_by_row_index(proposal.row_index),
        summary=summary,
        message=f"Rejected proposal {proposal.proposal_id} for record {proposal.record_id}. Dataset left unchanged.",
    )


# --- Multi-turn independent chat sessions ---
@app.get("/api/sessions", response_model=list[ChatSession])
def list_sessions() -> list[ChatSession]:
    return store.list_sessions()


@app.post("/api/sessions", response_model=ChatSession)
def create_session() -> ChatSession:
    return store.create_session()


@app.get("/api/sessions/{session_id}", response_model=ChatSession)
def get_session(session_id: str) -> ChatSession:
    session = store.sessions.get(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    return session


@app.delete("/api/sessions/{session_id}")
def delete_session(session_id: str) -> dict[str, bool]:
    deleted = store.delete_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    return {"deleted": True}


@app.post("/api/chat/stream")
async def chat_stream(request: ChatRequest) -> StreamingResponse:
    if not request.message.strip():
        raise HTTPException(status_code=400, detail="Message cannot be empty.")
    session = store.get_or_create_session(request.session_id)
    return StreamingResponse(
        stream_agent_response(
            session=session,
            user_message=request.message.strip(),
            selected_record_id=request.selected_record_id,
            simulate_tool_failure=request.simulate_tool_failure,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        },
    )
