import unittest
from semantic_search import expand_query, passages, search


class SemanticSearchTest(unittest.TestCase):
    def test_summary_rejects_missing_suite_before_inference(self):
        from unittest.mock import patch
        import evaluate_semantic_search as audit
        with patch.object(audit, 'RESERVE', []), patch.object(audit, 'LocalEmbedder') as model, \
                patch('sys.argv', ['evaluate', '.', '--suite-summary']):
            with self.assertRaisesRegex(ValueError, '134'):
                audit.main()
            model.assert_not_called()

    def test_summary_rejects_duplicate_suite_even_with_134_cases(self):
        from unittest.mock import patch
        import evaluate_semantic_search as audit
        with (
            patch.object(audit, 'RESERVE', [audit.APPLIED_SETS[0]]),
            patch.object(audit, 'LocalEmbedder') as model,
            patch('sys.argv', ['evaluate', '.', '--suite-summary']),
        ):
            with self.assertRaisesRegex(ValueError, '134'):
                audit.main()
            model.assert_not_called()

    def test_summary_runs_all_current_suites(self):
        from unittest.mock import patch
        import evaluate_semantic_search as audit
        with (
            patch.object(audit, 'LocalEmbedder'),
            patch.object(audit, 'evaluate', side_effect=lambda _, cases, *a, **kw: len(cases)) as run,
            patch('sys.argv', ['evaluate', '.', '--suite-summary']),
            patch('builtins.print') as output,
        ):
            self.assertEqual(audit.main(), 0)
            self.assertEqual(run.call_count, 18)
            output.assert_called_with('134/134 total passed')

    def test_invalid_evaluation_fails_before_inference(self):
        from evaluate_semantic_search import evaluate
        for cases in ([], [('q', (-1,))], [('q', (1,))], [('q', (False,))]):
            with self.subTest(cases=cases), self.assertRaises(ValueError):
                evaluate(['text'], cases, lambda _: self.fail("unexpected inference"))


    def test_overlap_only_when_new_content_remains(self):
        self.assertEqual(passages("a" * 280), ["a" * 280])
        self.assertEqual(passages("a" * 280 + "b"), ["a" * 280, "a" * 40 + "b"])

    def test_repeated_passages_do_not_crowd_out_other_matches(self):
        def embed(texts):
            self.assertEqual(texts, ["query: q", "passage: one", "passage: two"])
            return [[1, 0]] * len(texts)

        results = search("q", "one\n\none\n\ntwo", embed, limit=2)
        self.assertEqual([row["text"] for row in results], ["one", "two"])

    def test_opposite_bound_preserves_relative_ranking(self):
        def embed(texts):
            return [[1, 0], [1, 0], [0.9, 0.4]]

        material = "溫度上限為三十度。\n\n溫度下限為十度。"
        self.assertEqual(search("溫度的下限是多少", material, embed), [])
        results = search("溫度的下限是多少", material, lambda texts: [[1, 0]] * len(texts))
        self.assertEqual([row["text"] for row in results], ["溫度下限為十度。"])
        for query in ("比較溫度上限與下限", "濕度下限"):
            self.assertEqual(search(query, material, embed)[0]["text"], "溫度上限為三十度。")

    def test_question_window_keeps_short_and_compound_alternatives(self):
        def embed(texts):
            return [[1, 0], [1, 0], [0.988, 0.154]]

        material = "first\n\nsecond"
        self.assertEqual(len(search("如何判斷這組資料是否穩定", material, embed)), 1)
        for query in ("風怎麼形成", "如何比較兩組資料的差異", "資料分布"):
            self.assertEqual(len(search(query, material, embed)), 2)

    def test_linked_topics_keep_shared_subject_only(self):
        def embed(texts):
            return [[1, 0], [1, 0], [0.98, 0.2], [0.98, 0.2]]

        material = "降雨形成原因\n\n降雨影響交通\n\n大風影響交通"
        results = search("降雨原因與影響", material, embed)
        self.assertEqual([r["text"] for r in results], ["降雨形成原因", "降雨影響交通"])
        self.assertEqual(len(search("降雨原因", material, embed)), 1)

    def test_borderline_quantity_needs_support(self):
        def embed(texts):
            return [[1, 0], [0.86, 0.51]]

        self.assertFalse(search("目前失業率是多少", "失業率反映就業狀況", embed))
        self.assertTrue(search("目前失業率是多少", "失業率為百分之三", embed))
        self.assertFalse(search("如何計算密度", "速度等於路程除時間", embed))
        self.assertTrue(search("如何計算密度", "質量除以體積", embed))
        self.assertTrue(search("如何求梯形面積", "面積取決於底與高", embed))

    def test_expansion_needs_context(self):
        query = "兩個南極互相靠近"
        self.assertEqual(expand_query(query, "地理"), query)
        self.assertIn("磁極", expand_query(query, "磁鐵"))
        query = "買方和賣方如何議價"
        self.assertEqual(expand_query(query, "供給量與需求量"), query)
        self.assertEqual(expand_query("煙霧如何形成", "凝結"), "煙霧如何形成")

    def test_procedure_needs_more_than_topic_similarity(self):
        def embed(texts):
            return [[1, 0]] * len(texts)

        for query, description, instructions in [
            ("申請流程", "申請表有效期為一個月。", "先填表，再提交證件。"),
            ("烘焙步驟有哪些？", "烘焙能使麵糰膨脹。", "揉麵→發酵→烘烤"),
            ("備份程序", "備份可降低資料損失。", "第一步選取來源，第二步指定目的地。"),
        ]:
            results = search(query, description + "\n\n" + instructions, embed)
            self.assertEqual([row["text"] for row in results], [instructions])
        self.assertTrue(search("申請流程需要多久", "申請耗時三天。", embed))

    def test_answer_type_filters_high_similarity_distractors(self):
        def embed(texts):
            return [[1, 0]] * len(texts)

        for query, unrelated, answer in [
            ("考試能補考幾次", "補考在週三舉行", "可補考兩次"),
            ("入境須帶哪些證件", "入境需要排隊", "入境須出示護照"),
            ("造紙術起源於何處", "紙張可用於書寫", "造紙術源於中國"),
        ]:
            rows = search(query, unrelated + "\n\n" + answer, embed)
            self.assertEqual([row["text"] for row in rows], [answer])

    def test_vector_order_and_no_match(self):
        material = "heat moves through metal\n\nplants need sunlight"
        def embed(texts):
            return [[1, 0], [0.9, 0.1], [0, 1]]
        self.assertEqual(search("thermal conduction", material, embed)[0]["text"], "heat moves through metal")
        self.assertEqual(search("unrelated", material, lambda texts: [[1, 0], [0, 1], [0, 1]]), [])

    def test_relative_cutoff_retains_close_matches_and_rejects_distant_candidates(self):
        import math
        material = "first\n\nsecond\n\nthird"
        def vector(score):
            return [score, math.sqrt(1 - score * score)]
        def embed(texts):
            return [[1, 0], vector(0.89), vector(0.9), vector(0.87)]
        results = search("query", material, embed)
        self.assertEqual([result["text"] for result in results], ["second", "first"])
        self.assertEqual(len(search("query", material, embed, limit=1)), 1)
        self.assertEqual(search("query", material, embed, threshold=0.95), [])

    def test_input_bounds_and_invalid_model(self):
        with self.assertRaises(ValueError):
            search("", "text", lambda texts: [])
        with self.assertRaises(ValueError):
            passages("a" * 100001)
        with self.assertRaises(ValueError):
            search("query", "text", lambda texts: [[0, 0], [1, 0]])
        self.assertEqual(search("query", "", lambda texts: []), [])
        self.assertTrue(all(len(chunk) <= 280 for chunk in passages("a" * 1000)))
        with self.assertRaises(ValueError):
            passages("a\n\n" * 1001)


if __name__ == "__main__":
    unittest.main()
