"""
Local LLM Controller Backend API
FastAPI server for controlling local LLM models
"""
import os
import time
import logging
from pathlib import Path
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

import json
from pydantic import BaseModel

from controller import ModelController
from log_stream import tail_follow
from models import ControlResponse
from settings import SettingsStore
from system_stats import get_system_stats, stats_stream


# Configuration
settings = SettingsStore()
POLL_INTERVAL = 5  # seconds


# Global controller instance
controller = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager"""
    global controller
    
    # Startup
    print("=" * 50)
    print("Local LLM Controller Starting Up")
    print("=" * 50)
    
    controller = ModelController(settings.models_dir)
    print(f"Discovered {len(controller.models)} models:")
    for name, info in controller.models.items():
        print(f"  - {name} (tmux: {info['tmux_session']}, port: {info['port']})")
    
    print("=" * 50)
    
    yield
    
    # Shutdown
    print("\nLocal LLM Controller Shutting Down")


app = FastAPI(
    title="Local LLM Controller",
    description="API for controlling local LLM models via web interface",
    version="1.0.0",
    lifespan=lifespan
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allow all origins for LAN access
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SettingsUpdate(BaseModel):
    models_dir: str


@app.get("/api/settings")
async def get_settings():
    return {"models_dir": str(settings.models_dir)}


@app.put("/api/settings")
async def update_settings(update: SettingsUpdate):
    global controller

    raw_path = update.models_dir.strip()
    if not raw_path:
        raise HTTPException(status_code=400, detail="Model directory is required")

    models_dir = Path(raw_path).expanduser().resolve()
    if not models_dir.is_dir():
        raise HTTPException(status_code=400, detail="Model directory does not exist")

    new_controller = ModelController(models_dir)
    settings.save_models_dir(models_dir)
    controller = new_controller

    return {
        "models_dir": str(models_dir),
        "models_count": len(controller.models),
    }


@app.get("/api/models")
async def get_models():
    """
    Get all models and their current status
    This endpoint also triggers a status check for all models
    """
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")
    
    # Get all models and check their status
    models = controller.get_all_models()
    
    # Convert to response format
    return {
        "models": [
            {
                "name": m["name"],
                "path": m["path"],
                "status": m["status"],
                "launch_script": m["launch_script"],
                "port": m["port"],
                "tmux_session": m["tmux_session"],
                "last_checked": m["last_checked"],
                "error_message": m.get("error_message"),
                "active_processes": m.get("active_processes", [])
            }
            for m in models.values()
        ]
    }


@app.post("/api/models/{model_name}/start")
async def start_model(model_name: str):
    """Start a model"""
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")
    
    result = controller.control_model(model_name, "start")
    
    if not result["success"]:
        raise HTTPException(
            status_code=500,
            detail=result["message"]
        )
    
    return ControlResponse(
        success=True,
        message=result["message"],
        model_name=model_name
    )


@app.post("/api/models/{model_name}/stop")
async def stop_model(model_name: str):
    """Stop a model"""
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")
    
    result = controller.control_model(model_name, "stop")
    
    if not result["success"]:
        raise HTTPException(
            status_code=500,
            detail=result["message"]
        )
    
    return ControlResponse(
        success=True,
        message=result["message"],
        model_name=model_name
    )


@app.post("/api/models/{model_name}/restart")
async def restart_model(model_name: str):
    """Restart a model"""
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")
    
    result = controller.control_model(model_name, "restart")
    
    if not result["success"]:
        raise HTTPException(
            status_code=500,
            detail=result["message"]
        )
    
    return ControlResponse(
        success=True,
        message=result["message"],
        model_name=model_name
    )


@app.get("/api/models/{model_name}/log")
async def get_model_log(
    model_name: str,
    lines: int = 100,
    tail: int = 50
):
    """
    Get the log for a model with virtual scrolling support
    
    Args:
        model_name: Name of the model
        lines: Number of lines to return (default 100)
        tail: Start from this many lines from the end (default 50)
    """
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")
    
    result = controller.get_log(model_name, lines + tail)
    
    if "error" in result:
        raise HTTPException(
            status_code=500,
            detail=result["error"]
        )
    
    # Return the most recent lines
    all_lines = result["lines"]
    recent_lines = all_lines[-lines:] if len(all_lines) > lines else all_lines
    
    return {
        "model_name": model_name,
        "lines": recent_lines,
        "total_lines": result["total_lines"],
        "has_error": result["has_error"],
        "offset": len(all_lines) - len(recent_lines)
    }


@app.get("/api/models/{model_name}/log/stream")
async def stream_model_log(model_name: str):
    """
    SSE tail-follow log stream.

    Events:
      data: JSON object {"line": "...", "level": "info|error"}

    984 Bad Gateway:
      浏览器 EventSource 遇到 4xx/5xx at connection time 会视为不可用。
      这里保持 404，否则 FastAPI 会在进入流生成器后再抛异常。
    """
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")

    if model_name not in controller.models:
        raise HTTPException(status_code=404, detail=f"Model {model_name} not found")

    model = controller.models[model_name]
    log_file = Path(model["path"]) / "output.log"
    if not log_file.exists():
        raise HTTPException(status_code=404, detail="output.log not found")

    async def _gen():
        try:
            async for payload in tail_follow(str(log_file), initial_lines=200):
                if payload:
                    yield f"data: {payload}\n\n"
        except asyncio.CancelledError:
            return
        except Exception as exc:
            error_payload = json.dumps({"line": f"stream error: {exc}", "level": "error"})
            yield f"data: {error_payload}\n\n"

    return StreamingResponse(
        _gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/models/{model_name}/status")
async def get_model_status(model_name: str):
    """Get detailed status of a specific model"""
    if not controller:
        raise HTTPException(status_code=503, detail="Controller not initialized")
    
    status = controller.check_status(model_name)
    
    if "error" in status:
        raise HTTPException(
            status_code=404,
            detail=status["error"]
        )
    
    return status

@app.get("/health")
async def health_check():
    return {
        "status": "healthy",
        "models_count": len(controller.models) if controller else 0,
        "timestamp": time.time()
    }


@app.get("/api/system/stats")
async def get_system_stats_snapshot():
    """Single-shot system resource snapshot."""
    return await get_system_stats()


@app.get("/api/system/stats/stream")
async def stream_system_stats():
    """SSE stream of system resources, ~2s interval."""
    async def _gen():
        try:
            async for payload in stats_stream(interval=2.0):
                yield f"data: {payload}\n\n"
        except asyncio.CancelledError:
            return
        except Exception as exc:
            error_payload = json.dumps({"error": f"stream error: {exc}"}, ensure_ascii=False)
            yield f"data: {error_payload}\n\n"

    return StreamingResponse(
        _gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    import uvicorn
    
    print("Starting Local LLM Controller Backend on 0.0.0.0:8131")
    uvicorn.run(app, host="0.0.0.0", port=8131)
