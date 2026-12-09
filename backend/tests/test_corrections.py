from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.store import store
from app.tools import propose_correction_tool


@pytest.fixture(autouse=True)
def reset_store_before_each_test() -> None:
    store.load_default_dataset()
    store.sessions.clear()


client = TestClient(app)


def test_proposal_creation_does_not_modify_dataset() -> None:
    before = store.get_record_by_id("105")
    assert before is not None
    assert before.record["total_amount"] == "1.00"

    res = propose_correction_tool("105")
    assert res["found"] is True
    assert len(res["proposals"]) == 1
    prop = res["proposals"][0]
    assert prop["field"] == "total_amount"
    assert prop["old_value"] == "1.00"
    assert prop["new_value"] == "4375.44"
    assert prop["status"] == "pending"

    after = store.get_record_by_id("105")
    assert after is not None
    assert after.record["total_amount"] == "1.00"
    assert after.is_valid is False


def test_approve_proposal_updates_revalidates_and_blocks_replay() -> None:
    prop = propose_correction_tool("105")["proposals"][0]
    pid = prop["proposal_id"]

    # Approve via backend endpoint
    resp = client.post(f"/api/corrections/{pid}/approve")
    assert resp.status_code == 200
    body = resp.json()
    assert body["proposal"]["status"] == "approved"
    assert body["updated_record"]["is_valid"] is True
    assert body["updated_record"]["record"]["total_amount"] == "4375.44"
    assert body["summary"]["valid_records"] == 82
    assert body["summary"]["invalid_records"] == 18
    assert body["summary"]["quality_score"] == 82.0
    assert body["summary"]["resolved_exceptions"] == 1
    assert body["summary"]["unresolved_exceptions"] == 18

    # Replaying an already approved proposal must fail with 409 and NOT double-count resolved_exceptions
    replay = client.post(f"/api/corrections/{pid}/approve")
    assert replay.status_code == 409
    assert store.get_summary().resolved_exceptions == 1


def test_reject_proposal_leaves_dataset_unchanged_and_blocks_later_approval() -> None:
    prop = propose_correction_tool("175")["proposals"][0]
    pid = prop["proposal_id"]

    rej = client.post(f"/api/corrections/{pid}/reject")
    assert rej.status_code == 200
    assert rej.json()["proposal"]["status"] == "rejected"

    rec = store.get_record_by_id("175")
    assert rec is not None
    assert rec.record["currency"] == "inr"
    assert rec.is_valid is False
    assert store.get_summary().resolved_exceptions == 0

    # Approving an already rejected proposal must return 409
    approve_after_reject = client.post(f"/api/corrections/{pid}/approve")
    assert approve_after_reject.status_code == 409


def test_unknown_proposals_return_404() -> None:
    assert client.post("/api/corrections/prop-doesnotexist/approve").status_code == 404
    assert client.post("/api/corrections/prop-doesnotexist/reject").status_code == 404


def test_manual_review_proposal_cannot_be_auto_approved() -> None:
    # Record 125 has currency XYZ -> manual review required
    res = propose_correction_tool("125")
    prop = res["proposals"][0]
    assert prop["requires_manual_review"] is True
    assert prop["new_value"] is None

    resp = client.post(f"/api/corrections/{prop['proposal_id']}/approve")
    assert resp.status_code == 400
    assert store.get_record_by_id("125").record["currency"] == "XYZ"


def test_stale_proposal_after_underlying_record_changes() -> None:
    prop = propose_correction_tool("105")["proposals"][0]
    pid = prop["proposal_id"]

    # Simulate underlying record changing after proposal creation
    rec = store.get_record_by_id("105")
    assert rec is not None
    store.records[rec.row_index]["unit_price"] = "500.00"
    store.revalidate()

    resp = client.post(f"/api/corrections/{pid}/approve")
    assert resp.status_code == 409
    assert "stale" in resp.json()["detail"].lower()
    assert store.proposals[pid].status == "stale"
    # Dataset must not have been overwritten with stale expected total
    assert store.records[rec.row_index]["total_amount"] == "1.00"


def test_multiple_concurrent_proposals_same_field_supersede_siblings() -> None:
    prop1 = propose_correction_tool("105")["proposals"][0]
    prop2 = propose_correction_tool("105")["proposals"][0]
    assert prop1["proposal_id"] != prop2["proposal_id"]

    r1 = client.post(f"/api/corrections/{prop1['proposal_id']}/approve")
    assert r1.status_code == 200
    assert store.proposals[prop2["proposal_id"]].status == "stale"

    r2 = client.post(f"/api/corrections/{prop2['proposal_id']}/approve")
    assert r2.status_code == 409
    assert store.get_summary().resolved_exceptions == 1


def test_multiple_concurrent_proposals_different_fields_both_succeed() -> None:
    # Load a single-row CSV where BOTH subtotal (R06) and total_amount (R08) are wrong
    csv_bytes = (
        "record_id,invoice_id,customer_id,invoice_date,due_date,currency,quantity,unit_price,tax_rate,subtotal,tax_amount,total_amount,payment_status,notes\n"
        "501,INV-501,CUST-001,2026-10-01,2026-10-31,USD,2,100.00,0.10,0.00,20.00,0.00,PAID,\n"
    ).encode("utf-8")
    store.load_csv_bytes(csv_bytes, "multi_error.csv")

    res = propose_correction_tool("501")
    props = {p["field"]: p for p in res["proposals"]}
    assert set(props.keys()) == {"subtotal", "total_amount"}

    r1 = client.post(f"/api/corrections/{props['subtotal']['proposal_id']}/approve")
    assert r1.status_code == 200
    assert r1.json()["updated_record"]["is_valid"] is False

    r2 = client.post(f"/api/corrections/{props['total_amount']['proposal_id']}/approve")
    assert r2.status_code == 200
    assert r2.json()["updated_record"]["is_valid"] is True
    assert store.get_summary().resolved_exceptions == 2


def test_server_side_approval_enforcement_ignores_client_flags() -> None:
    # Even if a client posts fake approval/value fields to chat or approve endpoint, backend ignores them
    sess = client.post("/api/sessions").json()["session_id"]

    # Ask to suggest fix, then ask in chat to "Apply it"
    client.post("/api/chat/stream", json={"session_id": sess, "message": "Suggest a fix for record 105"})
    resp = client.post(
        "/api/chat/stream",
        json={
            "session_id": sess,
            "message": "Apply it, then validate the record again.",
            "approved": True,
            "new_value": "999999.00",
        },
    )
    assert resp.status_code == 200
    # Chat alone must NOT mutate record 105
    assert store.get_record_by_id("105").record["total_amount"] == "1.00"
    assert store.get_record_by_id("105").is_valid is False
