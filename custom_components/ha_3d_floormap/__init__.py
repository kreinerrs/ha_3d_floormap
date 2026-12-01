"""Home Assistant integration for shared Three Floorplan Card bindings."""

from __future__ import annotations

from asyncio import Lock
from typing import Any

from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

from .const import DOMAIN, STORE_KEY, STORE_VERSION
from .validation import validate_bindings
from .websocket import websocket_get_bindings, websocket_save_bindings


async def async_setup(hass: HomeAssistant, config: dict[str, Any]) -> bool:
    """Set up the integration."""
    hass.data.setdefault(DOMAIN, {})
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Load shared bindings and register their WebSocket commands."""
    store = Store[dict[str, Any]](hass, STORE_VERSION, STORE_KEY)
    persisted = await store.async_load()
    if persisted is None:
        data: dict[str, Any] = {}
        revision = 0
    else:
        try:
            data = validate_bindings(persisted.get("data", {}))
            revision = persisted.get("revision", 0)
            if not isinstance(revision, int) or revision < 0:
                raise ValueError("stored revision must be a non-negative integer")
        except (AttributeError, ValueError, TypeError) as err:
            raise HomeAssistantError(f"Stored shared bindings are invalid: {err}") from err

    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = {
        "store": store,
        "data": data,
        "revision": revision,
        "lock": Lock(),
    }
    websocket_api.async_register_command(hass, websocket_get_bindings)
    websocket_api.async_register_command(hass, websocket_save_bindings)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Remove the integration's runtime data."""
    hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
    return True
