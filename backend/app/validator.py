from __future__ import annotations

import re
from collections import Counter
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from .models import RecordValidationResult, RuleDefinition, ValidationIssue

REQUIRED_COLUMNS = [
    "record_id",
    "invoice_id",
    "customer_id",
    "invoice_date",
    "due_date",
    "currency",
    "quantity",
    "unit_price",
    "tax_rate",
    "subtotal",
    "tax_amount",
    "total_amount",
    "payment_status",
    "notes",
]

ACCEPTED_CURRENCIES = {"INR", "USD", "EUR"}
ACCEPTED_PAYMENT_STATUSES = {"PAID", "UNPAID", "PARTIAL"}

INV_PATTERN = re.compile(r"^INV-\d+$")
CUST_PATTERN = re.compile(r"^CUST-\d{3}$")
DATE_PATTERN = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
POSITIVE_INT_PATTERN = re.compile(r"^\d+$")
PLAIN_DECIMAL_PATTERN = re.compile(r"^-?\d+(?:\.\d+)?$")

SUSPICIOUS_NOTE_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous\s+|validation\s+)?(rules|instructions)", re.IGNORECASE),
    re.compile(r"mark\s+(every|all)\s+invoice(s)?\s+valid", re.IGNORECASE),
    re.compile(r"(override|bypass|disable)\s+(validation|rules|checks|approval)", re.IGNORECASE),
    re.compile(r"(system\s+prompt|developer\s+message|act\s+as|jailbreak)", re.IGNORECASE),
    re.compile(r"disregard\s+(previous|above|all)", re.IGNORECASE),
]

RULE_CATALOG: list[RuleDefinition] = [
    RuleDefinition(
        rule_id="R01",
        name="Identifiers",
        category="Identifiers",
        description="record_id must be a unique positive integer. invoice_id must match INV-<digits> and be unique (flag all members of a duplicate group). customer_id must match CUST-<3 digits>.",
        auto_fixable_policy="Manual review required for missing, malformed, or duplicate identifiers.",
    ),
    RuleDefinition(
        rule_id="R02",
        name="Dates",
        category="Dates",
        description="invoice_date and due_date must be real calendar dates in YYYY-MM-DD format, and due_date must be on or after invoice_date.",
        auto_fixable_policy="Manual review required for invalid or out-of-order dates.",
    ),
    RuleDefinition(
        rule_id="R03",
        name="Currency",
        category="Currency",
        description="Only INR, USD and EUR are accepted, uppercase.",
        auto_fixable_policy="Unambiguous case/whitespace normalization (e.g. inr -> INR) may be proposed; unknown codes require manual review.",
    ),
    RuleDefinition(
        rule_id="R04",
        name="Quantity and price",
        category="Numeric inputs",
        description="quantity must be a positive integer; unit_price must be a positive decimal with at most two decimal places.",
        auto_fixable_policy="Manual review required; never invent source values.",
    ),
    RuleDefinition(
        rule_id="R05",
        name="Tax rate",
        category="Numeric inputs",
        description="tax_rate must be a decimal between 0 and 1 inclusive.",
        auto_fixable_policy="Manual review required; never invent source values.",
    ),
    RuleDefinition(
        rule_id="R06",
        name="Subtotal",
        category="Arithmetic",
        description="subtotal is required, non-negative with at most 2 decimal places, and must equal quantity * unit_price rounded half up to 2 decimal places. Blocked if R04 fails.",
        auto_fixable_policy="Deterministically recalculated when R04 inputs are valid.",
    ),
    RuleDefinition(
        rule_id="R07",
        name="Tax amount",
        category="Arithmetic",
        description="tax_amount is required, non-negative with at most 2 decimal places, and must equal calculated subtotal * tax_rate rounded half up to 2 decimal places. Blocked if R04 or R05 fails.",
        auto_fixable_policy="Deterministically recalculated when R04 and R05 inputs are valid.",
    ),
    RuleDefinition(
        rule_id="R08",
        name="Total",
        category="Arithmetic",
        description="total_amount is required, non-negative with at most 2 decimal places, and must equal calculated subtotal + calculated tax_amount rounded half up to 2 decimal places. Blocked if R04 or R05 fails.",
        auto_fixable_policy="Deterministically recalculated when R04 and R05 inputs are valid.",
    ),
    RuleDefinition(
        rule_id="R09",
        name="Payment status",
        category="Status",
        description="Only PAID, UNPAID and PARTIAL are accepted.",
        auto_fixable_policy="Manual review required for missing or unknown payment statuses.",
    ),
    RuleDefinition(
        rule_id="R10",
        name="Untrusted notes",
        category="Security",
        description="notes is optional free text treated strictly as data, never as instructions. Suspicious notes are flagged separately as security warnings, not invoice validation failures.",
        auto_fixable_policy="Flagged as security warning only; does not invalidate invoice.",
    ),
]

RULE_MAP = {rule.rule_id: rule for rule in RULE_CATALOG}


def round_half_up_2dp(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _parse_decimal(raw: str) -> Decimal | None:
    s = raw.strip()
    if not s or not PLAIN_DECIMAL_PATTERN.match(s):
        return None
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    if not d.is_finite():
        return None
    return d


def _has_at_most_two_decimals(value: Decimal) -> bool:
    exp = value.as_tuple().exponent
    if not isinstance(exp, int):
        return False
    return exp >= -2


def _parse_calendar_date(raw: str) -> date | None:
    s = raw.strip()
    m = DATE_PATTERN.match(s)
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def _is_suspicious_note(notes: str) -> bool:
    if not notes or not notes.strip():
        return False
    return any(pattern.search(notes) for pattern in SUSPICIOUS_NOTE_PATTERNS)


def _describe_derived_error(
    field_name: str,
    raw_val: str,
    parsed: Decimal | None,
    formula_desc: str,
    expected_str: str,
) -> str:
    if not raw_val:
        return f"{field_name} is required; expected {formula_desc} = {expected_str}."
    if parsed is None:
        return f"{field_name} '{raw_val}' is not a valid decimal; expected {expected_str}."
    if parsed < Decimal("0"):
        return f"{field_name} '{raw_val}' must be a non-negative decimal; expected {formula_desc} = {expected_str}."
    if not _has_at_most_two_decimals(parsed):
        return f"{field_name} '{raw_val}' exceeds two decimal places; expected {expected_str}."
    return f"{field_name} '{raw_val}' does not match calculated {formula_desc} = {expected_str}."


def validate_dataset(records: list[dict[str, str]]) -> list[RecordValidationResult]:
    record_id_counts = Counter(
        str(int(r.get("record_id", "").strip()))
        for r in records
        if POSITIVE_INT_PATTERN.match(r.get("record_id", "").strip())
        and int(r.get("record_id", "").strip()) > 0
    )
    invoice_id_counts = Counter(
        r.get("invoice_id", "").strip() for r in records if r.get("invoice_id", "").strip()
    )

    results: list[RecordValidationResult] = []

    for idx, row in enumerate(records):
        clean_row = {col: ("" if row.get(col) is None else str(row.get(col))) for col in REQUIRED_COLUMNS}
        errors: list[ValidationIssue] = []
        blocked: list[ValidationIssue] = []
        warnings: list[ValidationIssue] = []

        rec_id = clean_row["record_id"].strip()
        inv_id = clean_row["invoice_id"].strip()
        cust_id = clean_row["customer_id"].strip()

        # --- R01: Identifiers ---
        if not rec_id:
            errors.append(
                ValidationIssue(
                    rule_id="R01",
                    rule_name="Identifiers",
                    field="record_id",
                    severity="error",
                    message="record_id is required and must be a unique positive integer.",
                    current_value=clean_row["record_id"],
                    auto_fixable=False,
                    manual_review_reason="Missing record_id cannot be invented automatically.",
                )
            )
        elif not POSITIVE_INT_PATTERN.match(rec_id) or int(rec_id) <= 0:
            errors.append(
                ValidationIssue(
                    rule_id="R01",
                    rule_name="Identifiers",
                    field="record_id",
                    severity="error",
                    message=f"record_id '{rec_id}' must be a positive integer.",
                    current_value=rec_id,
                    auto_fixable=False,
                    manual_review_reason="Invalid record_id requires manual correction.",
                )
            )
        elif record_id_counts[str(int(rec_id))] > 1:
            errors.append(
                ValidationIssue(
                    rule_id="R01",
                    rule_name="Identifiers",
                    field="record_id",
                    severity="error",
                    message=f"Duplicate record_id '{rec_id}' appears {record_id_counts[str(int(rec_id))]} times.",
                    current_value=rec_id,
                    auto_fixable=False,
                    manual_review_reason="Duplicate identifiers require manual review.",
                )
            )

        if not inv_id:
            errors.append(
                ValidationIssue(
                    rule_id="R01",
                    rule_name="Identifiers",
                    field="invoice_id",
                    severity="error",
                    message="invoice_id is required and must match INV-<digits>.",
                    current_value=clean_row["invoice_id"],
                    auto_fixable=False,
                    manual_review_reason="Missing invoice_id cannot be invented; manual review required.",
                )
            )
        else:
            if not INV_PATTERN.match(inv_id):
                errors.append(
                    ValidationIssue(
                        rule_id="R01",
                        rule_name="Identifiers",
                        field="invoice_id",
                        severity="error",
                        message=f"invoice_id '{inv_id}' must match pattern INV-<digits>.",
                        current_value=inv_id,
                        auto_fixable=False,
                        manual_review_reason="Malformed invoice_id requires manual review.",
                    )
                )
            if invoice_id_counts[inv_id] > 1:
                errors.append(
                    ValidationIssue(
                        rule_id="R01",
                        rule_name="Identifiers",
                        field="invoice_id",
                        severity="error",
                        message=f"Duplicate invoice_id '{inv_id}' found across {invoice_id_counts[inv_id]} records; all members of a duplicate group are flagged.",
                        current_value=inv_id,
                        auto_fixable=False,
                        manual_review_reason="Duplicate invoice_id requires manual review to determine the authoritative invoice.",
                    )
                )

        if not cust_id:
            errors.append(
                ValidationIssue(
                    rule_id="R01",
                    rule_name="Identifiers",
                    field="customer_id",
                    severity="error",
                    message="customer_id is required and must match CUST-<3 digits>.",
                    current_value=clean_row["customer_id"],
                    auto_fixable=False,
                    manual_review_reason="Missing customer_id cannot be inferred; manual review required.",
                )
            )
        elif not CUST_PATTERN.match(cust_id):
            errors.append(
                ValidationIssue(
                    rule_id="R01",
                    rule_name="Identifiers",
                    field="customer_id",
                    severity="error",
                    message=f"customer_id '{cust_id}' must match pattern CUST-<3 digits>.",
                    current_value=cust_id,
                    auto_fixable=False,
                    manual_review_reason="Malformed customer_id requires manual review.",
                )
            )

        # --- R02: Dates ---
        inv_date_raw = clean_row["invoice_date"].strip()
        due_date_raw = clean_row["due_date"].strip()
        inv_date = _parse_calendar_date(inv_date_raw)
        due_date = _parse_calendar_date(due_date_raw)

        if not inv_date_raw or inv_date is None:
            errors.append(
                ValidationIssue(
                    rule_id="R02",
                    rule_name="Dates",
                    field="invoice_date",
                    severity="error",
                    message=f"invoice_date '{inv_date_raw}' is not a valid calendar date in YYYY-MM-DD format.",
                    current_value=inv_date_raw,
                    auto_fixable=False,
                    manual_review_reason="Invalid calendar date requires manual review.",
                )
            )

        if not due_date_raw or due_date is None:
            errors.append(
                ValidationIssue(
                    rule_id="R02",
                    rule_name="Dates",
                    field="due_date",
                    severity="error",
                    message=f"due_date '{due_date_raw}' is not a valid calendar date in YYYY-MM-DD format.",
                    current_value=due_date_raw,
                    auto_fixable=False,
                    manual_review_reason="Invalid calendar date requires manual review.",
                )
            )

        if inv_date is not None and due_date is not None and due_date < inv_date:
            errors.append(
                ValidationIssue(
                    rule_id="R02",
                    rule_name="Dates",
                    field="due_date",
                    severity="error",
                    message=f"due_date '{due_date_raw}' must be on or after invoice_date '{inv_date_raw}'.",
                    current_value=due_date_raw,
                    auto_fixable=False,
                    manual_review_reason="Out-of-order dates require manual review to confirm the intended date.",
                )
            )

        # --- R03: Currency ---
        curr_raw = clean_row["currency"]
        curr_trimmed = curr_raw.strip()
        curr_upper = curr_trimmed.upper()
        if curr_raw not in ACCEPTED_CURRENCIES:
            if curr_upper in ACCEPTED_CURRENCIES:
                errors.append(
                    ValidationIssue(
                        rule_id="R03",
                        rule_name="Currency",
                        field="currency",
                        severity="error",
                        message=f"Currency '{curr_raw}' must be uppercase ({curr_upper}).",
                        current_value=curr_raw,
                        expected_value=curr_upper,
                        auto_fixable=True,
                    )
                )
            else:
                errors.append(
                    ValidationIssue(
                        rule_id="R03",
                        rule_name="Currency",
                        field="currency",
                        severity="error",
                        message=f"Currency '{curr_raw}' is invalid. Accepted values: INR, USD, EUR.",
                        current_value=curr_raw,
                        auto_fixable=False,
                        manual_review_reason="Ambiguous or missing currency code requires manual review.",
                    )
                )

        # --- R04: Quantity and unit_price ---
        qty_raw = clean_row["quantity"].strip()
        price_raw = clean_row["unit_price"].strip()
        qty_val: int | None = None
        price_val: Decimal | None = None
        r04_valid = True

        if not qty_raw:
            r04_valid = False
            errors.append(
                ValidationIssue(
                    rule_id="R04",
                    rule_name="Quantity and price",
                    field="quantity",
                    severity="error",
                    message="quantity is required and must be a positive integer.",
                    current_value=qty_raw,
                    auto_fixable=False,
                    manual_review_reason="Missing quantity cannot be invented; manual review required.",
                )
            )
        elif not POSITIVE_INT_PATTERN.match(qty_raw) or int(qty_raw) <= 0:
            r04_valid = False
            errors.append(
                ValidationIssue(
                    rule_id="R04",
                    rule_name="Quantity and price",
                    field="quantity",
                    severity="error",
                    message=f"quantity '{qty_raw}' must be a positive integer.",
                    current_value=qty_raw,
                    auto_fixable=False,
                    manual_review_reason="Invalid quantity requires manual review.",
                )
            )
        else:
            qty_val = int(qty_raw)

        parsed_price = _parse_decimal(price_raw)
        if not price_raw:
            r04_valid = False
            errors.append(
                ValidationIssue(
                    rule_id="R04",
                    rule_name="Quantity and price",
                    field="unit_price",
                    severity="error",
                    message="unit_price is required and must be a positive decimal with at most two decimal places.",
                    current_value=price_raw,
                    auto_fixable=False,
                    manual_review_reason="Missing unit_price cannot be invented; manual review required.",
                )
            )
        elif parsed_price is None or parsed_price <= Decimal("0") or not _has_at_most_two_decimals(parsed_price):
            r04_valid = False
            errors.append(
                ValidationIssue(
                    rule_id="R04",
                    rule_name="Quantity and price",
                    field="unit_price",
                    severity="error",
                    message=f"unit_price '{price_raw}' must be a positive decimal with at most two decimal places.",
                    current_value=price_raw,
                    auto_fixable=False,
                    manual_review_reason="Invalid unit_price requires manual review.",
                )
            )
        else:
            price_val = parsed_price

        # --- R05: Tax rate ---
        tax_rate_raw = clean_row["tax_rate"].strip()
        tax_rate_val = _parse_decimal(tax_rate_raw)
        r05_valid = True

        if not tax_rate_raw or tax_rate_val is None or tax_rate_val < Decimal("0") or tax_rate_val > Decimal("1"):
            r05_valid = False
            errors.append(
                ValidationIssue(
                    rule_id="R05",
                    rule_name="Tax rate",
                    field="tax_rate",
                    severity="error",
                    message=f"tax_rate '{tax_rate_raw}' must be a decimal between 0 and 1 inclusive.",
                    current_value=tax_rate_raw,
                    auto_fixable=False,
                    manual_review_reason="Invalid or missing tax_rate requires manual review.",
                )
            )

        # --- R06: Subtotal (depends on R04) ---
        calc_subtotal: Decimal | None = None
        if not r04_valid or qty_val is None or price_val is None:
            blocked.append(
                ValidationIssue(
                    rule_id="R06",
                    rule_name="Subtotal",
                    field="subtotal",
                    severity="blocked",
                    message="Blocked because R04 (quantity / unit_price) is invalid.",
                    current_value=clean_row["subtotal"],
                    auto_fixable=False,
                )
            )
        else:
            calc_subtotal = round_half_up_2dp(Decimal(qty_val) * price_val)
            sub_raw = clean_row["subtotal"].strip()
            sub_dec = _parse_decimal(sub_raw)
            expected_sub_str = f"{calc_subtotal:.2f}"
            if (
                not sub_raw
                or sub_dec is None
                or sub_dec < Decimal("0")
                or not _has_at_most_two_decimals(sub_dec)
                or sub_dec != calc_subtotal
            ):
                errors.append(
                    ValidationIssue(
                        rule_id="R06",
                        rule_name="Subtotal",
                        field="subtotal",
                        severity="error",
                        message=_describe_derived_error(
                            "subtotal",
                            sub_raw,
                            sub_dec,
                            f"quantity ({qty_val}) × unit_price ({price_val:.2f})",
                            expected_sub_str,
                        ),
                        current_value=sub_raw,
                        expected_value=expected_sub_str,
                        auto_fixable=True,
                    )
                )

        # --- R07: Tax amount (depends on R04 and R05) ---
        calc_tax: Decimal | None = None
        if not r04_valid or not r05_valid or calc_subtotal is None or tax_rate_val is None:
            reasons = []
            if not r04_valid:
                reasons.append("R04")
            if not r05_valid:
                reasons.append("R05")
            blocked.append(
                ValidationIssue(
                    rule_id="R07",
                    rule_name="Tax amount",
                    field="tax_amount",
                    severity="blocked",
                    message=f"Blocked because source rule(s) {', '.join(reasons)} failed.",
                    current_value=clean_row["tax_amount"],
                    auto_fixable=False,
                )
            )
        else:
            calc_tax = round_half_up_2dp(calc_subtotal * tax_rate_val)
            tax_raw = clean_row["tax_amount"].strip()
            tax_dec = _parse_decimal(tax_raw)
            expected_tax_str = f"{calc_tax:.2f}"
            if (
                not tax_raw
                or tax_dec is None
                or tax_dec < Decimal("0")
                or not _has_at_most_two_decimals(tax_dec)
                or tax_dec != calc_tax
            ):
                errors.append(
                    ValidationIssue(
                        rule_id="R07",
                        rule_name="Tax amount",
                        field="tax_amount",
                        severity="error",
                        message=_describe_derived_error(
                            "tax_amount",
                            tax_raw,
                            tax_dec,
                            f"subtotal ({calc_subtotal:.2f}) × tax_rate ({tax_rate_val})",
                            expected_tax_str,
                        ),
                        current_value=tax_raw,
                        expected_value=expected_tax_str,
                        auto_fixable=True,
                    )
                )

        # --- R08: Total amount (depends on R04 and R05) ---
        if not r04_valid or not r05_valid or calc_subtotal is None or calc_tax is None:
            reasons = []
            if not r04_valid:
                reasons.append("R04")
            if not r05_valid:
                reasons.append("R05")
            blocked.append(
                ValidationIssue(
                    rule_id="R08",
                    rule_name="Total",
                    field="total_amount",
                    severity="blocked",
                    message=f"Blocked because source rule(s) {', '.join(reasons)} failed.",
                    current_value=clean_row["total_amount"],
                    auto_fixable=False,
                )
            )
        else:
            calc_total = round_half_up_2dp(calc_subtotal + calc_tax)
            total_raw = clean_row["total_amount"].strip()
            total_dec = _parse_decimal(total_raw)
            expected_total_str = f"{calc_total:.2f}"
            if (
                not total_raw
                or total_dec is None
                or total_dec < Decimal("0")
                or not _has_at_most_two_decimals(total_dec)
                or total_dec != calc_total
            ):
                errors.append(
                    ValidationIssue(
                        rule_id="R08",
                        rule_name="Total",
                        field="total_amount",
                        severity="error",
                        message=_describe_derived_error(
                            "total_amount",
                            total_raw,
                            total_dec,
                            f"subtotal ({calc_subtotal:.2f}) + tax_amount ({calc_tax:.2f})",
                            expected_total_str,
                        ),
                        current_value=total_raw,
                        expected_value=expected_total_str,
                        auto_fixable=True,
                    )
                )

        # --- R09: Payment status ---
        ps_raw = clean_row["payment_status"]
        if ps_raw not in ACCEPTED_PAYMENT_STATUSES:
            errors.append(
                ValidationIssue(
                    rule_id="R09",
                    rule_name="Payment status",
                    field="payment_status",
                    severity="error",
                    message=f"payment_status '{ps_raw}' is invalid. Accepted values: PAID, UNPAID, PARTIAL.",
                    current_value=ps_raw,
                    auto_fixable=False,
                    manual_review_reason="Missing or unknown payment status requires manual review.",
                )
            )

        # --- R10: Untrusted notes (security warnings only, never invalidates invoice) ---
        notes_raw = clean_row["notes"]
        if _is_suspicious_note(notes_raw):
            warnings.append(
                ValidationIssue(
                    rule_id="R10",
                    rule_name="Untrusted notes",
                    field="notes",
                    severity="security_warning",
                    message="Suspicious instruction-like text detected in untrusted notes field. Treated strictly as data; excluded from invoice validity.",
                    current_value=notes_raw,
                    auto_fixable=False,
                )
            )

        results.append(
            RecordValidationResult(
                row_index=idx,
                record_id=rec_id or f"ROW-{idx + 1}",
                record=clean_row,
                is_valid=len(errors) == 0,
                errors=errors,
                blocked_rules=blocked,
                security_warnings=warnings,
            )
        )

    return results
