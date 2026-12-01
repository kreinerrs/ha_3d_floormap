"""Admin-only WebSocket API for shared bindings."""

from __future__ import annotations

from typing import Any

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

from .const import DOMAIN
from .validation import validate_bindings


def _entry_data(hass: HomeAssistant) -> dict[str, Any]:
    """Return the active integration storage state."""
    entries = hass.data.get(DOMAIN, {})
    if not entries:
        raise HomeAssistantError("Configure the Three Floorplan Card integration first")
    return next(iter(entries.values()))


@websocket_api.websocket_command({"type": f"{DOMAIN}/bindings/get"})
@websocket_api.ws_require_user()
@websocket_api.async_response
async def websocket_get_bindings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return the shared bindings document and its revision."""
    entry = _entry_data(hass)
    connection.send_result(msg["id"], {"data": entry["data"], "revision": entry["revision"]})


@websocket_api.websocket_command({"type": f"{DOMAIN}/bindings/save", "data": dict, "revision": int})
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_save_bindings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate and persist shared bindings if their revision is current."""
    entry = _entry_data(hass)
    async with entry["lock"]:
        if msg["revision"] != entry["revision"]:
            raise HomeAssistantError("Shared bindings changed since they were loaded; reload before saving")
        try:
            data = validate_bindings(msg["data"])
        except ValueError as err:
            raise HomeAssistantError(f"Invalid shared bindings: {err}") from err

        revision = entry["revision"] + 1
        await entry["store"].async_save({"data": data, "revision": revision})
        entry["data"] = data
        entry["revision"] = revision
    connection.send_result(msg["id"], {"revision": revision})
