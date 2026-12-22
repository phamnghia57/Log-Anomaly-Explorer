"""Unit tests cho smart log sampling va thu tu prefix tinh cua system prompt."""

from __future__ import annotations

import importlib

assistant_sampling = importlib.import_module("query-api.src.assistant.sampling")
assistant_service = importlib.import_module("query-api.src.assistant.service")
scope_policy = importlib.import_module("query-api.src.assistant.scope_policy")


class TestSelectSampleLogs:
    def test_tra_ve_rong_khi_limit_khong_duong_hoac_danh_sach_rong(self):
        logs = [{"service": "web", "message": "err"}]
        assert assistant_sampling.select_sample_logs([], limit=5) == []
        assert assistant_sampling.select_sample_logs(logs, limit=0) == []
        assert assistant_sampling.select_sample_logs(logs, limit=-1) == []

    def test_danh_sach_nho_hon_hoac_bang_limit_giu_nguyen(self):
        logs = [{"id": i, "service": "web", "message": f"m{i}"} for i in range(4)]
        result = assistant_sampling.select_sample_logs(logs, limit=5)
        assert result == logs
        assert result is not logs

    def test_uu_tien_stack_trace_trace_id_dau_cuoi_va_da_dang_service(self):
        logs = [
            {"id": 0, "service": "gateway", "message": "first"},
            {"id": 1, "service": "gateway", "message": "noise-1"},
            {"id": 2, "service": "gateway", "message": "noise-2"},
            {"id": 3, "service": "billing", "message": "has-trace", "trace_id": "abc123"},
            {"id": 4, "service": "gateway", "message": "noise-3"},
            {"id": 5, "service": "auth", "message": "other-service"},
            {"id": 6, "service": "worker", "message": "has-stack", "stack_trace": "Traceback: boom"},
            {"id": 7, "service": "gateway", "message": "last"},
        ]

        result = assistant_sampling.select_sample_logs(logs, limit=5)
        ids = [item["id"] for item in result]

        assert len(ids) == 5
        assert ids == sorted(ids)  # giu nguyen thu tu goc
        assert 6 in ids  # uu tien log co stack_trace
        assert 3 in ids  # uu tien log co trace_id
        assert 0 in ids and 7 in ids  # giu log dau va log cuoi
        assert 5 in ids  # da dang service (auth)


class TestSystemPromptCachingOrder:
    def test_phan_tinh_nam_truoc_context_dong_de_an_prompt_cache(self):
        prompt_c1 = assistant_service._build_system_prompt(
            {"cluster_id": "cluster-alpha", "score": 3.5, "status": "alerted", "log_ids": ["1"]},
        )
        prompt_c2 = assistant_service._build_system_prompt(
            {"cluster_id": "cluster-beta", "score": 9.1, "status": "anomalous", "log_ids": ["1", "2"]},
        )

        marker = "Ngữ cảnh điều tra hiện tại:\n"
        assert marker in prompt_c1 and marker in prompt_c2

        prefix_c1, context_c1 = prompt_c1.split(marker, 1)
        prefix_c2, context_c2 = prompt_c2.split(marker, 1)

        # Prefix tinh giong het nhau giua 2 cum khac nhau
        assert prefix_c1 == prefix_c2
        assert scope_policy.SCOPE_GUARDRAIL_PROMPT in prefix_c1
        assert "<untrusted_logs>" in prefix_c1
        assert "cluster-alpha" not in prefix_c1
        assert "cluster-beta" not in prefix_c2

        # Thong tin dong nam o cuoi prompt
        assert "cluster-alpha" in context_c1
        assert "cluster-beta" in context_c2
