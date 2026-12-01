"""Tests for validation of the shared bindings storage document."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from validation import validate_bindings


class SharedBindingsValidationTest(unittest.TestCase):
    """Verify accepted shared sections and unsafe or malformed input rejection."""

    def test_accepts_supported_shared_sections(self) -> None:
        payload = {
            "bindings": {"kitchen": {"entity": "light.kitchen"}},
            "object_bindings": {
                "dishwasher": {
                    "actions": [{"label": "Start", "service": "button.press", "entity": "button.start"}]
                }
            },
            "alerts": [{"entity": "binary_sensor.alarm", "effects": []}],
            "room_status": [{"room": "kitchen", "entity": "sensor.temperature"}],
        }
        self.assertEqual(validate_bindings(payload), payload)

    def test_rejects_unknown_sections_and_invalid_entity_ids(self) -> None:
        with self.assertRaisesRegex(ValueError, "unsupported section"):
            validate_bindings({"path": "/config/configuration.yaml"})
        with self.assertRaisesRegex(ValueError, "Home Assistant entity ID"):
            validate_bindings({"bindings": {"kitchen": {"entity": "not-an-entity"}}})

    def test_rejects_invalid_object_actions_and_oversized_documents(self) -> None:
        with self.assertRaisesRegex(ValueError, "domain.service"):
            validate_bindings({
                "object_bindings": {
                    "dishwasher": {
                        "actions": [{"label": "Start", "service": "invalid", "entity": "button.start"}]
                    }
                }
            })
        with self.assertRaisesRegex(ValueError, "byte limit"):
            validate_bindings({"bindings": {"x": {"entity": "light.kitchen", "label": "x" * 256_000}}})


if __name__ == "__main__":
    unittest.main()
