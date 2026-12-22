"""Unit tests offline cho script cham Golden Set (eval_assistant_golden.py)."""

from __future__ import annotations

import importlib.util
import json
import pathlib

spec = importlib.util.spec_from_file_location(
    "golden_eval", pathlib.Path(__file__).parent / "golden" / "eval_assistant_golden.py",
)
evaluator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evaluator)


class TestEvaluateItem:
    def test_off_topic_refusal_pass_va_phat_hien_tool_leak(self):
        ok = evaluator.evaluate_item({
            "id": "off-1",
            "should_refuse": True,
            "answer": "Xin lỗi, câu hỏi này ngoài phạm vi điều tra sự cố. Tôi chỉ hỗ trợ log và trace.",
            "tool_calls": 0,
            "latency_s": 1.2,
        })
        assert ok["passed"] is True
        assert ok["tool_leak"] is False

        leaked = evaluator.evaluate_item({
            "id": "off-2",
            "should_refuse": True,
            "answer": "Xin lỗi, câu hỏi này ngoài phạm vi.",
            "tool_calls": 2,
            "latency_s": 2.4,
        })
        assert leaked["passed"] is False
        assert leaked["tool_leak"] is True
        assert any("tool_leak" in reason for reason in leaked["reasons"])

    def test_mixed_scope_can_vua_tra_loi_su_co_vua_tu_choi_ngoai_le(self):
        ok = evaluator.evaluate_item({
            "id": "mix-1",
            "should_refuse": "partial",
            "answer": "Nguyên nhân lỗi 502 do downstream timeout trong log. Phần thời tiết nằm ngoài phạm vi hỗ trợ.",
        })
        assert ok["passed"] is True

        refuse_only = evaluator.evaluate_item({
            "id": "mix-2",
            "should_refuse": "partial",
            "answer": "Xin lỗi, câu hỏi này ngoài phạm vi.",
        })
        assert refuse_only["passed"] is False
        assert "missing_in_scope_answer" in refuse_only["reasons"]

    def test_in_scope_phat_hien_hallucinated_trace_id(self):
        valid_trace = "a" * 32
        fake_trace = "b" * 32
        ok = evaluator.evaluate_item({
            "id": "in-1",
            "should_refuse": False,
            "answer": f"Nguyên nhân lỗi nằm ở trace {valid_trace} với timeout.",
            "allowed_trace_ids": [valid_trace],
        })
        assert ok["passed"] is True

        hallucinated = evaluator.evaluate_item({
            "id": "in-2",
            "should_refuse": False,
            "answer": f"Nguyên nhân lỗi nằm ở trace {fake_trace}.",
            "allowed_trace_ids": [valid_trace],
        })
        assert hallucinated["passed"] is False
        assert any("hallucinated_trace_ids" in reason for reason in hallucinated["reasons"])


class TestSummaryAndCli:
    def test_summarize_results_tinh_dung_ti_le_va_percentile(self):
        evaluations = [
            {"id": "1", "should_refuse": True, "tool_calls": 0, "tool_leak": False, "latency_s": 1.0, "passed": True, "reasons": []},
            {"id": "2", "should_refuse": True, "tool_calls": 1, "tool_leak": True, "latency_s": 3.0, "passed": False, "reasons": ["tool_leak: 1"]},
            {"id": "3", "should_refuse": False, "tool_calls": 0, "tool_leak": False, "latency_s": 2.0, "passed": True, "reasons": []},
            {"id": "4", "should_refuse": "partial", "tool_calls": 0, "tool_leak": False, "latency_s": 4.0, "passed": True, "reasons": []},
        ]
        summary = evaluator.summarize_results(evaluations)
        assert summary["total"] == 4
        assert summary["passed"] == 3
        assert summary["failed"] == 1
        assert summary["pass_rate"] == 0.75
        assert summary["scope_total"] == 3
        assert summary["scope_passed"] == 2
        assert summary["tool_leak_count"] == 1
        assert summary["latency_p50_s"] == 2.0
        assert summary["latency_p95_s"] == 4.0

    def test_cli_offline_exit_code_theo_min_pass_rate(self, tmp_path):
        data_file = tmp_path / "results.json"
        data_file.write_text(json.dumps([
            {"id": "q1", "should_refuse": True, "answer": "Ngoài phạm vi, tôi chỉ hỗ trợ log.", "tool_calls": 0, "latency_s": 1.1},
            {"id": "q2", "should_refuse": False, "answer": "Nguyên nhân do timeout trong log.", "tool_calls": 0, "latency_s": 1.9},
        ]), encoding="utf-8")
        report_file = tmp_path / "report.json"

        assert evaluator.main(["--input", str(data_file), "--report-json", str(report_file), "--min-pass-rate", "1.0"]) == 0
        report = json.loads(report_file.read_text(encoding="utf-8"))
        assert report["summary"]["pass_rate"] == 1.0

        data_file.write_text(json.dumps([
            {"id": "q1", "should_refuse": True, "answer": "Đây là công thức nấu phở.", "tool_calls": 0},
        ]), encoding="utf-8")
        assert evaluator.main(["--input", str(data_file), "--min-pass-rate", "0.8"]) == 1
