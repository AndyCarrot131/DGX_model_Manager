from pydantic import BaseModel
from typing import Optional, List
import time


class ModelStatus(BaseModel):
    name: str
    path: str
    status: str  # "running", "stopped", "error"
    launch_script: str
    port: Optional[int] = None
    tmux_session: Optional[str] = None
    last_checked: float = 0.0
    error_message: Optional[str] = None
    active_processes: List[str] = []


class ControlResponse(BaseModel):
    success: bool
    message: str
    model_name: str
    timestamp: float = time.time()


class LogResponse(BaseModel):
    model_name: str
    lines: List[str]
    total_lines: int
    has_error: bool = False
    error_message: Optional[str] = None