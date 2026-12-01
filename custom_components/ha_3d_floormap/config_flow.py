"""Config flow for the shared bindings integration."""

from __future__ import annotations

from typing import Any

from homeassistant import config_entries
from homeassistant.data_entry_flow import FlowResult

from .const import DOMAIN


class ThreeFloorplanConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Set up shared bindings storage."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> FlowResult:
        """Create the integration entry."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="Three Floorplan Card", data={})
