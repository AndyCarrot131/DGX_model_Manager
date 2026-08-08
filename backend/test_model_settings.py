import json
import tempfile
import unittest
from pathlib import Path

from controller import ModelController


class ModelDiscoveryTests(unittest.TestCase):
    def test_new_model_is_discovered_after_controller_startup(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            models_dir = Path(temp_dir)
            controller = ModelController(models_dir)

            new_model = models_dir / "fara15-prismaAURA"
            new_model.mkdir()
            (new_model / "launch.sh").write_text("#!/bin/sh\n")

            self.assertIn("fara15-prismaAURA", controller.get_all_models())


class SettingsPersistenceTests(unittest.TestCase):
    def test_model_path_round_trips_through_settings_file(self):
        from settings import SettingsStore

        with tempfile.TemporaryDirectory() as temp_dir:
            config_path = Path(temp_dir) / "settings.json"
            models_dir = Path(temp_dir) / "local_models"
            models_dir.mkdir()

            SettingsStore(config_path).save_models_dir(models_dir)
            reloaded = SettingsStore(config_path)

            self.assertEqual(reloaded.models_dir, models_dir.resolve())
            self.assertEqual(
                json.loads(config_path.read_text())["models_dir"],
                str(models_dir.resolve()),
            )


if __name__ == "__main__":
    unittest.main()
