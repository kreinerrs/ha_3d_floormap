"""Validation for data saved in Home Assistant's shared bindings storage."""

from __future__ import annotations

import json
import re
from typing import Any

_ENTITY_ID = re.compile(r"^[a-z0-9_]+\.[a-z0-9_]+$")
_SERVICE = re.compile(r"^[a-z0-9_]+\.[a-z0-9_]+$")
_ROOT_KEYS = {"bindings", "object_bindings", "alerts", "room_status"}
_MAX_BYTES = 256_000


def _entity_id(value: Any, path: str) -> None:
    if not isinstance(value, str) or not _ENTITY_ID.fullmatch(value):
        raise ValueError(f"{path} must be a Home Assistant entity ID")


def validate_bindings(value: Any) -> dict[str, Any]:
    """Validate the shared bindings document and its supported sections."""
    if not isinstance(value, dict):
        raise ValueError("document must be a JSON object")
    unknown = set(value) - _ROOT_KEYS
    if unknown:
        raise ValueError(f"unsupported section: {sorted(unknown)[0]}")

    result = dict(value)
    for section in ("bindings", "object_bindings"):
        entries = result.get(section, {})
        if not isinstance(entries, dict):
            raise ValueError(f"{section} must be a JSON object")
        for key, entry in entries.items():
            if not isinstance(key, str) or not key or not isinstance(entry, dict):
                raise ValueError(f"{section} entries must be named JSON objects")
            if section == "bindings":
                _entity_id(entry.get("entity"), f"{section}.{key}.entity")
            if section == "object_bindings":
                for field in ("entity", "door_entity", "remaining_entity", "program_entity"):
                    if field in entry:
                        _entity_id(entry[field], f"{section}.{key}.{field}")
                actions = entry.get("actions", [])
                if not isinstance(actions, list):
                    raise ValueError(f"{section}.{key}.actions must be an array")
                for index, action in enumerate(actions):
                    path = f"{section}.{key}.actions[{index}]"
                    if not isinstance(action, dict) or not isinstance(action.get("label"), str):
                        raise ValueError(f"{path} must contain a label")
                    if not isinstance(action.get("service"), str) or not _SERVICE.fullmatch(action["service"]):
                        raise ValueError(f"{path}.service must be a domain.service")
                    _entity_id(action.get("entity"), f"{path}.entity")

    for section, key_name in (("alerts", "entity"), ("room_status", "room")):
        entries = result.get(section, [])
        if not isinstance(entries, list):
            raise ValueError(f"{section} must be a JSON array")
        for index, entry in enumerate(entries):
            if not isinstance(entry, dict) or not isinstance(entry.get(key_name), str) or not entry[key_name]:
                raise ValueError(f"{section}[{index}].{key_name} must be a non-empty string")
            if section == "alerts":
                _entity_id(entry[key_name], f"{section}[{index}].{key_name}")
                if not isinstance(entry.get("effects"), list):
                    raise ValueError(f"{section}[{index}].effects must be an array")
            else:
                _entity_id(entry.get("entity"), f"{section}[{index}].entity")

    try:
        encoded = json.dumps(result, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except (TypeError, ValueError) as err:
        raise ValueError("document must contain only finite JSON values") from err
    if len(encoded) > _MAX_BYTES:
        raise ValueError(f"document exceeds the {_MAX_BYTES}-byte limit")
    return result
