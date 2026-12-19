import unittest
from score_tutor import summarize, METRICS, EVIDENCE


class TutorScores(unittest.TestCase):
    def setUp(self):
        self.rows = [dict.fromkeys(EVIDENCE, "synthetic") | dict.fromkeys(METRICS, 2)
                     | dict(case=f"T{i}", date="2026-12-19", approved=True, assessed=True, major_error=False)
                     for i in range(1, 6)]

    def test_threshold_per_metric(self):
        self.rows[0]["advice"] = 0
        self.assertTrue(summarize(self.rows)["passed"])
        self.rows[1]["advice"] = 1
        self.assertFalse(summarize(self.rows)["passed"])

    def test_veto(self):
        for change in (dict(privacy=1), dict(major_error=True)):
            result = summarize([self.rows[0] | change, *self.rows[1:]])
            self.assertFalse(result["passed"])
            self.assertEqual(result["failed_cases"], ["T1"])

    def test_missing_evidence_in_any_required_field(self):
        for field in EVIDENCE:
            for marker in (" N/a ", "unassessed", "未評量"):
                with self.subTest(field=field, marker=marker), self.assertRaises(ValueError):
                    summarize([row | {field: marker} for row in self.rows])

    def test_date_requires_dashes(self):
        with self.assertRaises(ValueError):
            summarize([self.rows[0] | {"date": "20261219"}, *self.rows[1:]])

    def test_incomplete(self):
        for change in (dict(assessed=False), dict(response="未評量"), dict(approved=False), dict(model="other"), dict(case="T2"),
                       dict(response=" "), dict(date="invalid"), dict(privacy=True)):
            with self.assertRaises(ValueError):
                summarize([self.rows[0] | change, *self.rows[1:]])
        with self.assertRaises(ValueError):
            summarize(self.rows[:-1])


if __name__ == "__main__":
    unittest.main()
