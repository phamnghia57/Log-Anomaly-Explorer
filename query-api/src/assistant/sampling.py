"""Chon mau log dai dien truoc khi dua vao ngu canh <untrusted_logs> cho AI Assistant."""

from __future__ import annotations


def _non_empty(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def select_sample_logs(logs: list[dict], limit: int = 5) -> list[dict]:
    """Chon toi da `limit` log dai dien, giu nguyen thu tu goc cua `logs`.

    Uu tien theo thu tu:
    1. Log dau tien co `stack_trace`.
    2. Log dau tien co `trace_id` chua nam trong tap da chon (uu tien `trace_id` khac).
    3. Log dau tien va log cuoi cung.
    4. Cac log co `service` chua xuat hien trong tap da chon.
    5. Dien them tu dau danh sach cho du `limit`.
    """
    if limit <= 0 or not logs:
        return []
    if len(logs) <= limit:
        return list(logs)

    selected: set[int] = set()

    def add(index: int) -> None:
        if len(selected) < limit:
            selected.add(index)

    # 1. Log dau tien co stack_trace.
    for index, log in enumerate(logs):
        if _non_empty(log.get("stack_trace")):
            add(index)
            break

    # 2. Log dau tien co trace_id (uu tien trace_id chua co trong selected).
    seen_traces = {
        trace_id for index in selected if (trace_id := _non_empty(logs[index].get("trace_id")))
    }
    first_trace_index: int | None = None
    for index, log in enumerate(logs):
        trace_id = _non_empty(log.get("trace_id"))
        if not trace_id:
            continue
        if first_trace_index is None:
            first_trace_index = index
        if index not in selected and trace_id not in seen_traces:
            add(index)
            break
    else:
        if first_trace_index is not None and first_trace_index not in selected:
            add(first_trace_index)

    # 3. Log dau tien va log cuoi cung.
    add(0)
    add(len(logs) - 1)

    # 4. Da dang service.
    seen_services = {
        service for index in selected if (service := _non_empty(logs[index].get("service")))
    }
    for index, log in enumerate(logs):
        if len(selected) >= limit:
            break
        service = _non_empty(log.get("service"))
        if service and service not in seen_services:
            add(index)
            seen_services.add(service)

    # 5. Dien them tu dau danh sach cho du limit.
    for index in range(len(logs)):
        if len(selected) >= limit:
            break
        add(index)

    return [logs[index] for index in sorted(selected)]
