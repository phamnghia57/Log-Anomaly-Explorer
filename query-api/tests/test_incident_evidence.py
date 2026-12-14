from importlib import import_module

import httpx
import pytest

evidence = import_module("query-api.src.incident_evidence")


@pytest.mark.parametrize(("code", "data", "expected"), [
    (404, {}, "not_found"),
    (200, {"data": []}, "not_found"),
    (200, {"data": [{"traceID": "abc"}]}, "available"),
    (503, {}, "unavailable"),
    (200, {"unexpected": True}, "unavailable"),
])
def test_jaeger_status_distinguishes_missing_trace_from_outage(monkeypatch, code, data, expected):
    monkeypatch.setattr(evidence.config, "JAEGER_QUERY_URL", "http://jaeger.test/jaeger")
    def respond(request):
        assert request.url.path == "/jaeger/api/traces/abc"
        return httpx.Response(code, json=data)
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        assert evidence._trace_status(client, "abc") == expected


def test_jaeger_timeout_is_unavailable(monkeypatch):
    monkeypatch.setattr(evidence.config, "JAEGER_QUERY_URL", "http://jaeger.test/jaeger")
    def timeout(request):
        raise httpx.ReadTimeout("test timeout", request=request)
    with httpx.Client(transport=httpx.MockTransport(timeout)) as client:
        assert evidence._trace_status(client, "abc") == "unavailable"


def test_evidence_excludes_end_boundary_and_preserves_trace_after_log_retention():
    class Clusters:
        def episode_evidence_points(self, *_):
            return [
                {},
                {"evidence_refs": [
                    {"log_id": "gone", "timestamp": "2026-01-01T00:04:00+00:00", "trace_id": "abc"},
                    {"log_id": "next", "timestamp": "2026-01-01T00:05:00+00:00", "trace_id": "def"},
                ]},
            ], False
    class Logs:
        def get_logs(self, ids):
            assert ids == ["gone"]
            return []
    start = evidence.utc_timestamp("2026-01-01T00:00:00Z")
    end = evidence.utc_timestamp("2026-01-01T00:05:00Z")
    result = evidence.read_episode_evidence(Clusters(), Logs(), "c", start, end)
    assert result["logs"] == [] and result["missing_logs"] == 1 and result["incomplete"]
    assert [trace["trace_id"] for trace in result["traces"]] == ["abc"]
