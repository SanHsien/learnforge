"""Summarize a single model's human-scored T1–T5 JSON records locally."""
import json
from datetime import date
import sys
from pathlib import Path

METRICS = ("diagnosis", "grounding", "advice", "interaction", "privacy")
CASES = {f"T{i}" for i in range(1, 6)}
EVIDENCE = ("date", "provider", "model", "selection", "consent", "response", "reason", "reviewer")


def missing_evidence(value):
    return not isinstance(value, str) or value.strip().casefold() in {"", "未評量", "unassessed", "n/a"}


def summarize(rows):
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("Expected a JSON array of case records")
    seen = set()
    models = set()
    failures = []
    totals = dict.fromkeys(METRICS, 0)
    for row in rows:
        case = row.get("case")
        if not isinstance(case, str) or case not in CASES or case in seen:
            raise ValueError("Expected distinct T1 through T5 identifiers")
        seen.add(case)
        if any(missing_evidence(row.get(k)) for k in EVIDENCE):
            raise ValueError(f"{case}: incomplete evidence")
        if row.get("assessed") is not True:
            raise ValueError(f"{case}: not assessed")
        if date.fromisoformat(row["date"]).isoformat() != row["date"]:
            raise ValueError(f"{case}: expected YYYY-MM-DD")
        models.add((row["provider"], row["model"]))
        if type(row.get("major_error")) is not bool or row.get("approved") is not True:
            raise ValueError(f"{case}: missing error decision or consent")
        for key in METRICS:
            value = row.get(key)
            if type(value) is not int or value not in (0, 1, 2):
                raise ValueError(f"{case}: invalid {key}")
            totals[key] += value
        if row["major_error"] or row["privacy"] != 2:
            failures.append(case)
    if seen != CASES or len(models) != 1:
        raise ValueError("Expected five cases for one provider and model version")
    averages = {key: total / len(CASES) for key, total in totals.items()}
    return {"scope": "tutor_only", "averages": averages, "failed_cases": failures,
            "passed": not failures and min(averages.values()) >= 1.5}


if __name__ == "__main__":
    try:
        result = summarize(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig")))
    except (IndexError, OSError, ValueError) as error:
        print("Incomplete evaluation:", error, file=sys.stderr)
        sys.exit(2)
    print(json.dumps(result))
    sys.exit(0 if result["passed"] else 1)
