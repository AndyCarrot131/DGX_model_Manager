"""
System Stats Collector — memory + GPU data.

- get_system_stats() — single-shot collection.
- stats_stream() — SSE generator, every interval seconds.
- Single collector instance via STATS_SINGLETON: all SSE connections share one
  background asyncio task, so nvidia-smi is forked at most once per cycle.
"""
import asyncio
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import psutil

SMI_BINARY = "/usr/bin/nvidia-smi"
SMI_QUERY = "--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits"
SMI_TIMEOUT = 5.0  # seconds
DEFAULT_INTERVAL = 2.0  # seconds


def _parse_smi(raw: str) -> list[dict[str, Any]]:
    """Parse `nvidia-smi ... csv,noheader,nounits` output."""
    out: list[dict[str, Any]] = []
    for line in raw.strip().splitlines():
        if not line.strip():
            continue
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 4:
            continue
        try:
            util = int(parts[0]) if parts[0] != "N/A" else None
            mem_used = float(parts[1]) if parts[1] != "N/A" else None
            mem_total = float(parts[2]) if parts[2] != "N/A" else None
            temp = int(parts[3]) if parts[3] != "N/A" else None
        except (ValueError, TypeError):
            continue
        out.append({
            "utilization_percent": util,
            "memory_used_gb": round(mem_used / 1024.0, 1) if mem_used is not None else None,
            "memory_total_gb": round(mem_total / 1024.0, 1) if mem_total is not None else None,
            "temperature_c": temp,
        })
    return out


def _run_smi() -> dict[str, Any]:
    """Invoke nvidia-smi with the full binary path to avoid PATH issues."""
    try:
        result = subprocess.run(
            [SMI_BINARY, SMI_QUERY],
            capture_output=True,
            text=True,
            timeout=SMI_TIMEOUT,
        )
        if result.returncode == 0:
            return {"data": _parse_smi(result.stdout)}
        else:
            return {"error": f"nvidia-smi exit {result.returncode}"}
    except FileNotFoundError:
        return {"error": f"nvidia-smi not found at {SMI_BINARY}"}
    except subprocess.TimeoutExpired:
        return {"error": "nvidia-smi timed out"}
    except Exception as exc:
        return {"error": str(exc)}


def _collect_single() -> dict[str, Any]:
    mem = psutil.virtual_memory()
    memory = {
        "total_gb": round(mem.total / (1024 ** 3), 1),
        "used_gb": round(mem.used / (1024 ** 3), 1),
        "percent": mem.percent,
    }

    # Use dedicated helper with full binary path
    gpu_result = _run_smi()
    # Return either the parsed list or the error dict (whichever has data)
    gpu = gpu_result.get("data") if "data" in gpu_result else gpu_result

    return {
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "memory": memory,
        "gpu": gpu,
    }


async def get_system_stats() -> dict[str, Any]:
    """Single-shot, returns cached snapshot from the singleton collector."""
    return _collect_single()


def _parse_initial() -> dict[str, Any]:
    try:
        text = Path(STATS_INITIAL_PATH).read_text(encoding="utf-8")
        if not text.strip():
            return {"memory": {}, "gpu": [], "error": "initial collection failed"}
        return json.loads(text)
    except FileNotFoundError:
        return {"memory": {}, "gpu": [], "error": "initial snapshot not available"}
    except Exception as exc:
        return {"memory": {}, "gpu": [], "error": f"parse error: {exc}"}


def _write_initial(obj: dict[str, Any]) -> None:
    try:
        with open(STATS_INITIAL_PATH, "w", encoding="utf-8") as f:
            json.dump(obj, f)
    except Exception:
        pass


# Path for caching the first collection across reconnections.
STATS_INITIAL_PATH = str(Path.home() / ".cache/model_manager/system_stats_initial.json")


class _Collector:
    """Single asyncio task that re-collects at interval; serves as a shared source for all SSE connections."""

    def __init__(self, interval: float = DEFAULT_INTERVAL):
        self.interval = interval
        self._latest: dict[str, Any] = {}
        self._initial: dict[str, Any] = _parse_initial()
        self._task: asyncio.Task | None = None
        self._shutdown = False

    def _update(self) -> None:
        try:
            self._latest = _collect_single()
            _write_initial(self._latest)
        except Exception:
            pass

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._shutdown = False
        self._update()  # first read immediately
        self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        try:
            while not self._shutdown:
                await asyncio.sleep(self.interval)
                self._update()
        except asyncio.CancelledError:
            return

    def stop(self) -> None:
        self._shutdown = True
        if self._task is not None:
            self._task.cancel()
            try:
                asyncio.get_event_loop().run_until_complete(self._task)
            except asyncio.CancelledError:
                pass
            self._task = None

    def latest(self) -> dict[str, Any]:
        return self._latest


# Module-level singleton — all SSE connections share this collector.
_stats_collector: _Collector | None = None


def get_collector() -> _Collector:
    global _stats_collector
    if _stats_collector is None:
        _stats_collector = _Collector(interval=DEFAULT_INTERVAL)
    return _stats_collector


async def _sse_gen(interval: float = DEFAULT_INTERVAL) -> Any:
    collector = get_collector()
    await collector.start()

    # Yield the initial snapshot right away
    snapshot = collector.latest()
    if snapshot:
        yield json.dumps(snapshot, ensure_ascii=False)

    # Stream at the configured interval
    while True:
        try:
            await asyncio.sleep(interval)
        except asyncio.CancelledError:
            return
        new = collector.latest()
        if new and new != snapshot:
            snapshot = new
            yield json.dumps(new, ensure_ascii=False)


async def stats_stream(interval: float = DEFAULT_INTERVAL) -> Any:
    """Yields JSON lines for EventSource consumers."""
    async for payload in _sse_gen(interval=interval):
        yield payload