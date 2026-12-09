from __future__ import annotations

import csv
import io
import uuid
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from .config import settings
from .models import (
    AnalyticsResponse,
    ChartDatum,
    ChatMessage,
    ChatSession,
    CorrectionProposal,
    DatasetSummary,
    QualitySnapshot,
    RecordValidationResult,
)
from .validator import REQUIRED_COLUMNS, validate_dataset


class ProposalConflictError(ValueError):
    """Raised when a proposal is stale, already approved, or already rejected."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class DataStore:
    def __init__(self) -> None:
        self.dataset_name: str = "invoices.csv"
        self.dataset_version: int = 0
        self.records: list[dict[str, str]] = []
        self.validation_results: list[RecordValidationResult] = []
        self.resolved_exceptions: int = 0
        self.proposals: dict[str, CorrectionProposal] = {}
        self.sessions: dict[str, ChatSession] = {}
        self.quality_history: list[QualitySnapshot] = []

        self.load_default_dataset()

    def load_default_dataset(self) -> DatasetSummary:
        path = Path(settings.default_dataset_path)
        if not path.exists():
            fallback = Path(__file__).resolve().parent.parent.parent / "invoices.csv"
            path = fallback
        return self.load_csv_bytes(path.read_bytes(), path.name)

    def load_csv_bytes(self, content: bytes, filename: str) -> DatasetSummary:
        if not content or not content.strip():
            raise ValueError("Uploaded CSV file is empty.")

        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError(
                "Uploaded file is not valid UTF-8 encoded CSV text."
            ) from exc

        reader = csv.reader(io.StringIO(text))
        rows = list(reader)
        if not rows:
            raise ValueError("Uploaded CSV file is empty.")

        headers = [h.strip() for h in rows[0]]
        if not any(headers):
            raise ValueError("Uploaded CSV header row is empty.")

        # Detect duplicate headers explicitly (pandas would silently rename them)
        header_counts = Counter(headers)
        duplicates = [h for h, cnt in header_counts.items() if cnt > 1 and h != ""]
        if duplicates:
            raise ValueError(
                f"Uploaded CSV contains duplicate column header(s): {', '.join(sorted(duplicates))}"
            )

        missing_cols = [c for c in REQUIRED_COLUMNS if c not in headers]
        if missing_cols:
            raise ValueError(
                f"Uploaded CSV is missing required column(s): {', '.join(missing_cols)}"
            )

        expected_width = len(headers)
        data_rows = [r for r in rows[1:] if any(cell.strip() for cell in r)]
        if not data_rows:
            raise ValueError("Uploaded CSV contains a header row but no invoice data rows.")

        for idx, row in enumerate(data_rows, start=2):
            if len(row) != expected_width:
                raise ValueError(
                    f"Malformed CSV at line {idx}: expected {expected_width} columns, found {len(row)}."
                )

        # Build DataFrame via pandas for structured ingestion and fast record conversion
        df = pd.DataFrame(data_rows, columns=headers, dtype=str).fillna("")
        return self._load_dataframe(df, filename)

    def _load_dataframe(self, df: pd.DataFrame, dataset_name: str) -> DatasetSummary:
        self.dataset_name = dataset_name
        self.dataset_version += 1
        self.records = df[REQUIRED_COLUMNS].astype(str).to_dict(orient="records")
        self.resolved_exceptions = 0
        self.proposals.clear()
        self.quality_history.clear()

        # Clear stale proposal/record pointers on existing chat sessions
        for sess in self.sessions.values():
            sess.selected_record_id = None
            sess.last_discussed_record_id = None
            sess.last_proposal_id = None

        self.revalidate(snapshot_label="Initial load")
        return self.get_summary()

    def revalidate(self, snapshot_label: str | None = None) -> list[RecordValidationResult]:
        self.validation_results = validate_dataset(self.records)
        if snapshot_label is not None:
            summary = self.get_summary()
            self.quality_history.append(
                QualitySnapshot(
                    timestamp=_now_iso(),
                    label=snapshot_label,
                    quality_score=summary.quality_score,
                    valid_records=summary.valid_records,
                    invalid_records=summary.invalid_records,
                )
            )
        return self.validation_results

    def get_summary(self) -> DatasetSummary:
        total = len(self.validation_results)
        valid = sum(1 for r in self.validation_results if r.is_valid)
        invalid = total - valid
        quality_score = round((valid / total) * 100, 2) if total > 0 else 0.0

        # Exception definition: each failed invoice validation rule (R01-R09) is one exception.
        # R10 security warnings are excluded from invoice validity and exception counts.
        unresolved = sum(len(r.errors) for r in self.validation_results)
        security_warnings = sum(len(r.security_warnings) for r in self.validation_results)
        auto_fixable = sum(
            1 for r in self.validation_results for e in r.errors if e.auto_fixable
        )
        manual_review = sum(
            1 for r in self.validation_results for e in r.errors if not e.auto_fixable
        )

        return DatasetSummary(
            dataset_name=self.dataset_name,
            total_records=total,
            valid_records=valid,
            invalid_records=invalid,
            quality_score=quality_score,
            resolved_exceptions=self.resolved_exceptions,
            unresolved_exceptions=unresolved,
            security_warnings_count=security_warnings,
            auto_fixable_count=auto_fixable,
            manual_review_count=manual_review,
        )

    def get_record_by_id(self, record_id: str) -> RecordValidationResult | None:
        target = record_id.strip()
        for r in self.validation_results:
            if r.record_id == target or r.record.get("invoice_id", "").strip().upper() == target.upper():
                return r
        return None

    def get_record_by_row_index(self, row_index: int) -> RecordValidationResult | None:
        if 0 <= row_index < len(self.validation_results):
            return self.validation_results[row_index]
        return None

    def filter_records(
        self,
        status: str | None = None,
        currency: str | None = None,
        rule_id: str | None = None,
        payment_status: str | None = None,
        search: str | None = None,
        security_only: bool = False,
    ) -> list[RecordValidationResult]:
        items = self.validation_results
        if status == "valid":
            items = [r for r in items if r.is_valid]
        elif status == "invalid":
            items = [r for r in items if not r.is_valid]

        if currency:
            if currency == "(empty)":
                items = [r for r in items if not r.record.get("currency", "").strip()]
            else:
                items = [r for r in items if r.record.get("currency", "") == currency]

        if rule_id:
            items = [
                r
                for r in items
                if any(e.rule_id == rule_id for e in r.errors)
                or any(b.rule_id == rule_id for b in r.blocked_rules)
                or any(w.rule_id == rule_id for w in r.security_warnings)
            ]

        if payment_status:
            if payment_status == "(empty)":
                items = [r for r in items if not r.record.get("payment_status", "").strip()]
            else:
                items = [r for r in items if r.record.get("payment_status", "") == payment_status]

        if security_only:
            items = [r for r in items if len(r.security_warnings) > 0]

        if search:
            q = search.strip().lower()
            items = [
                r
                for r in items
                if q in r.record_id.lower()
                or any(q in v.lower() for v in r.record.values())
                or any(q in e.rule_id.lower() or q in e.message.lower() for e in r.errors)
            ]

        return items

    def get_analytics(
        self,
        status: str | None = None,
        currency: str | None = None,
        error_category: str | None = None,
    ) -> AnalyticsResponse:
        summary = self.get_summary()
        filtered = self.filter_records(
            status=status,
            currency=currency,
            rule_id=error_category,
        )

        f_total = len(filtered)
        f_valid = sum(1 for r in filtered if r.is_valid)
        f_invalid = f_total - f_valid

        validation_status = [
            ChartDatum(
                label="Valid",
                key="valid",
                count=f_valid,
                filter_type="status",
                filter_value="valid",
            ),
            ChartDatum(
                label="Invalid",
                key="invalid",
                count=f_invalid,
                filter_type="status",
                filter_value="invalid",
            ),
        ]

        rule_counts = Counter()
        for r in filtered:
            for e in r.errors:
                rule_counts[e.rule_id] += 1
        errors_by_rule = [
            ChartDatum(
                label=rule_id,
                key=rule_id,
                count=count,
                filter_type="rule_id",
                filter_value=rule_id,
            )
            for rule_id, count in sorted(rule_counts.items())
        ]

        curr_counts = Counter(
            (r.record.get("currency", "") or "(empty)") for r in filtered
        )
        invoices_by_currency = [
            ChartDatum(
                label=curr,
                key=curr,
                count=count,
                filter_type="currency",
                filter_value=curr,
            )
            for curr, count in sorted(curr_counts.items(), key=lambda x: (-x[1], x[0]))
        ]

        ps_counts = Counter(
            (r.record.get("payment_status", "") or "(empty)") for r in filtered
        )
        payment_status = [
            ChartDatum(
                label=ps,
                key=ps,
                count=count,
                filter_type="payment_status",
                filter_value=ps,
            )
            for ps, count in sorted(ps_counts.items(), key=lambda x: (-x[1], x[0]))
        ]

        available_currencies = sorted(
            {(r.record.get("currency", "") or "(empty)") for r in self.validation_results}
        )
        available_rules = sorted(
            {e.rule_id for r in self.validation_results for e in r.errors}
        )

        return AnalyticsResponse(
            summary=summary,
            filtered_total=f_total,
            filtered_valid=f_valid,
            filtered_invalid=f_invalid,
            validation_status=validation_status,
            errors_by_rule=errors_by_rule,
            invoices_by_currency=invoices_by_currency,
            payment_status=payment_status,
            quality_history=self.quality_history,
            available_currencies=available_currencies,
            available_rules=available_rules,
        )

    def create_proposal(
        self,
        row_index: int,
        record_id: str,
        invoice_id: str,
        rule_id: str,
        rule_name: str,
        field: str,
        old_value: str,
        new_value: str | None,
        rationale: str,
        requires_manual_review: bool,
    ) -> CorrectionProposal:
        proposal_id = f"prop-{uuid.uuid4().hex[:8]}"
        proposal = CorrectionProposal(
            proposal_id=proposal_id,
            dataset_version=self.dataset_version,
            row_index=row_index,
            record_id=record_id,
            invoice_id=invoice_id,
            rule_id=rule_id,
            rule_name=rule_name,
            field=field,
            old_value=old_value,
            new_value=new_value,
            rationale=rationale,
            requires_manual_review=requires_manual_review,
            status="manual_review" if requires_manual_review else "pending",
            created_at=_now_iso(),
        )
        self.proposals[proposal_id] = proposal
        return proposal

    def approve_proposal(self, proposal_id: str) -> tuple[CorrectionProposal, RecordValidationResult | None]:
        proposal = self.proposals.get(proposal_id)
        if proposal is None:
            raise KeyError(f"Proposal '{proposal_id}' not found.")
        if proposal.requires_manual_review or proposal.new_value is None:
            raise ValueError(
                f"Proposal '{proposal_id}' requires manual review and cannot be auto-applied."
            )
        if proposal.status == "approved":
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' was already approved and cannot be replayed."
            )
        if proposal.status == "rejected":
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' was already rejected and cannot be approved."
            )
        if proposal.status == "stale" or proposal.dataset_version != self.dataset_version:
            proposal.status = "stale"
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' is stale because the dataset has changed."
            )

        target_res = self.get_record_by_row_index(proposal.row_index)
        if target_res is None or target_res.record_id != proposal.record_id:
            target_res = self.get_record_by_id(proposal.record_id)
        if target_res is None:
            proposal.status = "stale"
            raise KeyError(f"Record '{proposal.record_id}' no longer exists.")

        # Stale check 1: underlying field value changed since proposal creation
        current_val = self.records[target_res.row_index].get(proposal.field, "")
        if current_val != proposal.old_value:
            proposal.status = "stale"
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' is stale: field '{proposal.field}' on record '{proposal.record_id}' "
                f"changed from '{proposal.old_value}' to '{current_val}'."
            )

        # Stale check 2: re-verify that the deterministic rule still expects the exact same value
        matching_issue = next(
            (
                e
                for e in target_res.errors
                if e.rule_id == proposal.rule_id
                and e.field == proposal.field
                and e.auto_fixable
                and e.expected_value == proposal.new_value
            ),
            None,
        )
        if matching_issue is None:
            proposal.status = "stale"
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' is stale: underlying inputs changed and rule {proposal.rule_id} "
                f"no longer expects '{proposal.new_value}'."
            )

        before_errors = len(target_res.errors)
        self.records[target_res.row_index][proposal.field] = proposal.new_value
        proposal.status = "approved"
        proposal.resolved_at = _now_iso()

        # Mark any other concurrent pending proposals for the exact same (row_index, field) as stale
        for other in self.proposals.values():
            if (
                other.proposal_id != proposal.proposal_id
                and other.status == "pending"
                and other.row_index == proposal.row_index
                and other.field == proposal.field
            ):
                other.status = "stale"
                other.resolved_at = _now_iso()

        self.revalidate(snapshot_label=f"Fix #{proposal.record_id} ({proposal.rule_id})")
        updated = self.get_record_by_row_index(target_res.row_index)
        after_errors = len(updated.errors) if updated else 0
        delta = max(0, before_errors - after_errors)
        self.resolved_exceptions += delta
        return proposal, updated

    def reject_proposal(self, proposal_id: str) -> CorrectionProposal:
        proposal = self.proposals.get(proposal_id)
        if proposal is None:
            raise KeyError(f"Proposal '{proposal_id}' not found.")
        if proposal.status == "approved":
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' was already approved and cannot be rejected."
            )
        if proposal.status == "rejected":
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' was already rejected."
            )
        if proposal.status == "stale":
            raise ProposalConflictError(
                f"Proposal '{proposal_id}' is already stale."
            )
        proposal.status = "rejected"
        proposal.resolved_at = _now_iso()
        return proposal

    # --- Chat Sessions ---
    def create_session(self, title: str = "New analysis") -> ChatSession:
        session_id = f"sess-{uuid.uuid4().hex[:8]}"
        now = _now_iso()
        session = ChatSession(
            session_id=session_id,
            title=title,
            created_at=now,
            updated_at=now,
        )
        self.sessions[session_id] = session
        return session

    def get_or_create_session(self, session_id: str) -> ChatSession:
        if session_id in self.sessions:
            return self.sessions[session_id]
        now = _now_iso()
        session = ChatSession(
            session_id=session_id,
            title="New analysis",
            created_at=now,
            updated_at=now,
        )
        self.sessions[session_id] = session
        return session

    def list_sessions(self) -> list[ChatSession]:
        return sorted(self.sessions.values(), key=lambda s: s.updated_at, reverse=True)

    def delete_session(self, session_id: str) -> bool:
        return self.sessions.pop(session_id, None) is not None

    def append_message(self, session_id: str, message: ChatMessage) -> ChatSession:
        session = self.get_or_create_session(session_id)
        if len(session.messages) == 0 and message.role == "user":
            session.title = message.content[:42] + ("..." if len(message.content) > 42 else "")
        session.messages.append(message)
        session.updated_at = _now_iso()
        return session


store = DataStore()
