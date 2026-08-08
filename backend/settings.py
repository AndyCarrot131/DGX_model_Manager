"""Persistent application settings."""

import json
import os
from pathlib import Path


DEFAULT_MODELS_DIR = Path("~/Desktop/local_models").expanduser()
DEFAULT_CONFIG_PATH = Path(
    os.environ.get("MODEL_MANAGER_CONFIG", "~/.config/model_manager/settings.json")
).expanduser()


class SettingsStore:
    def __init__(self, config_path: Path = DEFAULT_CONFIG_PATH):
        self.config_path = config_path.expanduser()

    @property
    def models_dir(self) -> Path:
        if not self.config_path.is_file():
            return DEFAULT_MODELS_DIR.resolve()
        try:
            data = json.loads(self.config_path.read_text())
            configured_path = data.get("models_dir")
            if isinstance(configured_path, str) and configured_path.strip():
                return Path(configured_path).expanduser().resolve()
        except (OSError, json.JSONDecodeError):
            pass
        return DEFAULT_MODELS_DIR.resolve()

    def save_models_dir(self, models_dir: Path) -> None:
        resolved = models_dir.expanduser().resolve()
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = self.config_path.with_suffix(".tmp")
        temp_path.write_text(
            json.dumps({"models_dir": str(resolved)}, indent=2) + "\n"
        )
        temp_path.replace(self.config_path)
