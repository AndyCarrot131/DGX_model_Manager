"""
Log Stream Helper
- 供 FastAPI SSE 端点调用。
- 职责：先发送尾部历史，再用 watchfiles.awatch 做增量 follow。
"""
import asyncio
import json
import os
import re
from pathlib import Path
from typing import AsyncGenerator

_KEYWORDS = ["error", "exception", "failed", "fatal"]
_PATTERN = re.compile("|".join(_KEYWORDS), re.IGNORECASE)


def _classify_level(line: str) -> str:
    return "error" if _PATTERN.search(line) else "info"


async def _prepare_initial(path: Path, initial_lines: int) -> AsyncGenerator[str, None]:
    if path.exists() and path.is_file():
        text = path.read_text(encoding="utf-8", errors="replace")
        all_lines = text.splitlines()
        start = max(0, len(all_lines) - max(1, initial_lines))
        for line in all_lines[start:]:
            payload = {"line": line, "level": _classify_level(line)}
            yield json.dumps(payload, ensure_ascii=False)


async def tail_follow(path: str, initial_lines: int = 200) -> AsyncGenerator[str, None]:
    p = Path(os.path.expanduser(path))

    try:
        async for payload in _prepare_initial(p, initial_lines):
            yield payload
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        yield json.dumps({"line": f"log stream unavailable: {exc}", "level": "error"}, ensure_ascii=False)
        return

    last_size = p.stat().st_size if p.exists() else 0

    try:
        async for _ in _watch_changes(p.parent):
            try:
                current = p.stat().st_size
            except FileNotFoundError:
                continue

            if current < last_size:
                last_size = 0
                try:
                    async for payload in _prepare_initial(p, max(initial_lines, 1000)):
                        yield payload
                except asyncio.CancelledError:
                    raise
                current = p.stat().st_size if p.exists() else 0

            if current > last_size:
                try:
                    with p.open("r", encoding="utf-8", errors="replace") as f:
                        f.seek(last_size)
                        chunk = f.read()
                except FileNotFoundError:
                    continue

                if chunk:
                    for line in chunk.splitlines():
                        payload = {"line": line, "level": _classify_level(line)}
                        yield json.dumps(payload, ensure_ascii=False)

                last_size = current
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        yield json.dumps({"line": f"stream error: {exc}", "level": "error"}, ensure_ascii=False)


async def _watch_changes(log_dir: Path) -> AsyncGenerator[None, None]:
    try:
        from watchfiles import awatch
    except Exception as exc:
        raise RuntimeError(f"watchfiles import failed: {exc}") from exc

    try:
        async for _ in awatch(log_dir):
            yield
    except asyncio.CancelledError:
        raise
