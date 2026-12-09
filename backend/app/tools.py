from __future__ import annotations

from typing import Any

from .models import CorrectionProposal, RecordValidationResult
from .store import store
from .validator import RULE_MAP


class ToolExecutionError(RuntimeError):
    pass


def retrieve_records_tool(
    status: str | None = None,
    currency: str | None = None,
    rule_id: str | None = None,
    record_id: str | None = None,
    limit: int = 25,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    """Tool 1: Retrieve dataset summary, filtered records, or a single record."""
    if simulate_failure:
        raise ToolExecutionError(
            "retrieve_records_tool failed: simulated data warehouse timeout while fetching invoice records."
        )

    if record_id:
        rec = store.get_record_by_id(record_id)
        if rec is None:
            return {"found": False, "record_id": record_id, "record": None}
        return {"found": True, "record": rec.model_dump()}

    filtered = store.filter_records(status=status, currency=currency, rule_id=rule_id)
    summary = store.get_summary()
    return {
        "summary": summary.model_dump(),
        "total_matched": len(filtered),
        "records": [r.model_dump() for r in filtered[:limit]],
    }


def validate_records_tool(
    record_id: str | None = None,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    """Tool 2: Deterministic validation on a specific record or the full dataset."""
    if simulate_failure:
        raise ToolExecutionError(
            "validate_records_tool failed: simulated deterministic rule engine unavailability."
        )

    if record_id:
        rec = store.get_record_by_id(record_id)
        if rec is None:
            return {"found": False, "record_id": record_id}
        rule_refs = [
            RULE_MAP[issue.rule_id].model_dump()
            for issue in [*rec.errors, *rec.blocked_rules, *rec.security_warnings]
            if issue.rule_id in RULE_MAP
        ]
        return {
            "found": True,
            "record": rec.model_dump(),
            "rules": rule_refs,
        }

    summary = store.get_summary()
    invalid_records = [r for r in store.validation_results if not r.is_valid]
    security_records = [r for r in store.validation_results if r.security_warnings]
    error_breakdown: dict[str, int] = {}
    for r in invalid_records:
        for e in r.errors:
            error_breakdown[e.rule_id] = error_breakdown.get(e.rule_id, 0) + 1

    return {
        "summary": summary.model_dump(),
        "invalid_records": [r.model_dump() for r in invalid_records],
        "security_warning_records": [r.model_dump() for r in security_records],
        "error_breakdown": error_breakdown,
    }


def propose_correction_tool(
    record_id: str,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    """Tool 3: Generate deterministic correction proposals or manual review flags without modifying data."""
    if simulate_failure:
        raise ToolExecutionError(
            "propose_correction_tool failed: simulated proposal service error."
        )

    rec: RecordValidationResult | None = store.get_record_by_id(record_id)
    if rec is None:
        return {"found": False, "record_id": record_id, "proposals": []}

    if rec.is_valid:
        return {
            "found": True,
            "record_id": rec.record_id,
            "already_valid": True,
            "proposals": [],
        }

    proposals: list[CorrectionProposal] = []
    for err in rec.errors:
        if err.auto_fixable and err.expected_value is not None:
            rationale = (
                f"Deterministic fix per {err.rule_id} ({err.rule_name}): {err.message}"
            )
            prop = store.create_proposal(
                row_index=rec.row_index,
                record_id=rec.record_id,
                invoice_id=rec.record.get("invoice_id", ""),
                rule_id=err.rule_id,
                rule_name=err.rule_name,
                field=err.field,
                old_value=rec.record.get(err.field, ""),
                new_value=err.expected_value,
                rationale=rationale,
                requires_manual_review=False,
            )
            proposals.append(prop)
        else:
            rationale = (
                err.manual_review_reason
                or f"Manual review required under {err.rule_id} ({err.rule_name})."
            )
            prop = store.create_proposal(
                row_index=rec.row_index,
                record_id=rec.record_id,
                invoice_id=rec.record.get("invoice_id", ""),
                rule_id=err.rule_id,
                rule_name=err.rule_name,
                field=err.field,
                old_value=rec.record.get(err.field, ""),
                new_value=None,
                rationale=rationale,
                requires_manual_review=True,
            )
            proposals.append(prop)

    return {
        "found": True,
        "record_id": rec.record_id,
        "already_valid": False,
        "proposals": [p.model_dump() for p in proposals],
    }


def apply_correction_tool(
    proposal_id: str,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    """Tool 4: Apply a server-verified pending correction proposal and revalidate.

    Only invoked by the server-side approval endpoint POST /api/corrections/{proposal_id}/approve.
    Never trusts client-supplied approval flags or values.
    """
    if simulate_failure:
        raise ToolExecutionError(
            "apply_correction_tool failed: simulated write lock failure."
        )

    proposal, updated = store.approve_proposal(proposal_id)
    summary = store.get_summary()
    return {
        "proposal": proposal,
        "updated_record": updated,
        "summary": summary,
    }
