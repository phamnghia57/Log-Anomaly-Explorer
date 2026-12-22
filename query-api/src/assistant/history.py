"""Rut gon ket qua `tool` cua cac luot hoi thoai cu khi gui lai len model."""

from __future__ import annotations

TRUNCATED_TOOL_SUFFIX = "... [đã rút gọn kết quả tool cũ]"


def compact_old_tool_messages(messages: list[dict], max_chars: int) -> list[dict]:
    """Giu nguyen tool message o luot gan nhat, rut gon tool message o luot cu.

    Khong sua truc tiep dict/list dau vao (luon tao ban sao nong khi cat).
    """
    if max_chars <= 0 or not messages:
        return list(messages)

    last_user_idx = -1
    for index in range(len(messages) - 1, -1, -1):
        if messages[index].get("role") == "user":
            last_user_idx = index
            break

    if last_user_idx <= 0:
        return list(messages)

    compacted: list[dict] = []
    for index, entry in enumerate(messages):
        if index < last_user_idx and entry.get("role") == "tool":
            content = entry.get("content")
            if isinstance(content, str) and len(content) > max_chars:
                compacted.append({**entry, "content": f"{content[:max_chars]}{TRUNCATED_TOOL_SUFFIX}"})
                continue
        compacted.append(entry)
    return compacted
