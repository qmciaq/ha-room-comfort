"""The room-level thermostat."""

from homeassistant.components.climate import ClimateEntity, ClimateEntityFeature, HVACAction, HVACMode
from homeassistant.const import ATTR_TEMPERATURE, UnitOfTemperature
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from .entity import RoomEntity


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([RoomThermostat(entry.runtime_data)])


class RoomThermostat(RoomEntity, ClimateEntity):
    """One target temperature; ordinary radiators or a timed AC assist."""

    _attr_name = None
    _attr_temperature_unit = UnitOfTemperature.CELSIUS
    _attr_native_temperature_unit = UnitOfTemperature.CELSIUS
    _attr_target_temperature_step = 0.5
    _attr_min_temp = 5
    _attr_max_temp = 30
    _attr_supported_features = (
        ClimateEntityFeature.TARGET_TEMPERATURE
        | ClimateEntityFeature.PRESET_MODE
        | ClimateEntityFeature.TURN_ON
        | ClimateEntityFeature.TURN_OFF
    )

    def __init__(self, controller):
        super().__init__(controller, "thermostat")

    @property
    def hvac_modes(self):
        return [HVACMode.OFF, HVACMode.HEAT, *([HVACMode.COOL] if self.controller.ac else [])]

    @property
    def hvac_mode(self):
        return HVACMode(self.controller.mode)

    @property
    def current_temperature(self):
        return self.controller.temperature

    @property
    def native_current_temperature(self):
        return self.controller.temperature

    @property
    def target_temperature(self):
        return self.controller.target

    @property
    def native_target_temperature(self):
        return self.controller.target

    @property
    def hvac_action(self):
        if not self.controller.enabled or self.controller.mode == "off":
            return HVACAction.OFF
        if self.controller.status in ("heating", "boosting"):
            return HVACAction.HEATING
        if self.controller.status == "cooling":
            return HVACAction.COOLING
        return HVACAction.IDLE

    @property
    def preset_modes(self):
        return ["radiators", *(["boost"] if self.controller.ac else [])]

    @property
    def preset_mode(self):
        return "boost" if self.controller.boost_until is not None else "radiators"

    def _radiator_last_seen_entities(self):
        registry = er.async_get(self.controller.hass)
        sensors = {}
        for entity_id in self.controller.radiators:
            radiator = registry.async_get(entity_id)
            if not radiator or radiator.platform != "mqtt" or not radiator.device_id:
                continue
            for entry in er.async_entries_for_device(registry, radiator.device_id):
                if (
                    not entry.disabled
                    and entry.domain == "sensor"
                    and entry.platform == "mqtt"
                    and entry.original_device_class == "timestamp"
                    and "_last_seen_" in entry.unique_id
                ):
                    sensors[entity_id] = entry.entity_id
                    break
        return sensors

    @property
    def extra_state_attributes(self):
        c = self.controller
        return {
            "room_comfort": True,
            "room_name": c.config["name"],
            "config_entry_id": c.entry.entry_id,
            "control_switch": c.entity_ids.get("control_devices"),
            "boost_button": c.entity_ids.get("heat_boost"),
            "cancel_boost_button": c.entity_ids.get("cancel_boost"),
            "controller_status": c.status,
            "demand_status": c.demand.status,
            "control_devices": c.enabled,
            "room_sensor": c.config["temperature_sensor"],
            "radiators": c.radiators,
            "radiator_last_seen_entities": self._radiator_last_seen_entities(),
            "air_conditioner": c.ac or None,
            "windows": c.config["windows"],
            "window_open_seconds": c.config["window_open_seconds"],
            "window_close_seconds": c.config["window_close_seconds"],
            "window_pause_cooling": c.config["window_pause_cooling"],
            "window_auto_bypass": c.config["window_auto_bypass"],
            "window_auto_bypass_hours": c.config["window_auto_bypass_hours"],
            "window_bypassed_contacts": sorted(c.conditions.bypassed_windows),
            "radiator_window_contacts": c.config["radiator_window_contacts"],
            "window_paused_radiators": sorted(c.window_paused_radiators),
            "window_resuming": bool(c.conditions.resuming_windows)
            and c.conditions.resuming_windows == c.conditions.blocked_windows,
            "window_pending": c.conditions.window_pending,
            "presence_sensors": c.config["presence_sensors"],
            "room_occupied": c.conditions.occupied,
            "room_absent_since": c.conditions.absent_since,
            "condition_status": c.condition_status,
            "heat_absence_minutes": c.config["heat_absence_minutes"],
            "cool_absence_minutes": c.config["cool_absence_minutes"],
            "pause_heat_when_empty": c.config["pause_heat_when_empty"],
            "pause_cool_when_empty": c.config["pause_cool_when_empty"],
            "boost_duration_minutes": c.config["boost_minutes"],
            "boost_ends_at": c.boost_until,
            "boost_remaining_seconds": max(0, int(c.boost_until - c.now())) if c.boost_until else 0,
            "desired_radiator_heat": c.demand.radiator_heat,
            "desired_ac_mode": c.demand.ac_mode,
            "device_errors": dict(c.errors),
            "outdoor_policy": c.config["outdoor_policy"],
            "outdoor_settings": c.outdoor_settings,
            "outdoor_temperature": c.outdoor_temperature,
            "outdoor_status": c.outdoor_status,
            "control_method": c.config["control_method"],
            "heat_demand_percent": round(c.heat_output * 100, 1),
            "home_profile": c.profile,
            "profile_temperatures": dict(c.active_targets),
            "heating_profile_temperatures": dict(c.targets),
            "cooling_profile_temperatures": dict(c.cool_targets) if c.ac else {},
            "coming_home_mode": c.coming_home_mode,
            "coming_home_mode_entity": c.entity_ids.get("coming_home_mode"),
            "profile_temperature_unit": "°C",
            "profile_temperature_entities": {key: c.entity_ids.get(f"{key}_cool_temperature" if c.mode == "cool" else f"{key}_temperature") for key in c.targets},
            "heating_profile_temperature_entities": {key: c.entity_ids.get(f"{key}_temperature") for key in c.targets},
            "cooling_profile_temperature_entities": {key: c.entity_ids.get(f"{key}_cool_temperature") for key in c.targets} if c.ac else {},
            "household_entities": dict(c.household.entity_ids) if c.household else {},
        }

    async def async_set_hvac_mode(self, hvac_mode):
        mode = str(hvac_mode)
        if mode not in [str(m) for m in self.hvac_modes]:
            raise HomeAssistantError("Unsupported room HVAC mode")
        await self.controller.async_change(mode=mode, cancel_boost=True)

    async def async_set_temperature(self, **kwargs):
        target = kwargs.get(ATTR_TEMPERATURE, self.controller.target)
        mode = kwargs.get("hvac_mode", self.controller.mode)
        if str(mode) not in [str(m) for m in self.hvac_modes]:
            raise HomeAssistantError("Unsupported room HVAC mode")
        await self.controller.async_change(target=target, mode=str(mode),
                                           cancel_boost=str(mode) != "heat")

    async def async_set_preset_mode(self, preset_mode):
        if preset_mode == "boost" and self.controller.ac:
            await self.controller.async_boost()
        elif preset_mode == "radiators":
            await self.controller.async_change(mode="heat", cancel_boost=True)
        else:
            raise HomeAssistantError("Unsupported room preset")

    async def async_turn_on(self):
        await self.controller.async_change(mode="heat", cancel_boost=True)

    async def async_turn_off(self):
        await self.controller.async_change(mode="off", cancel_boost=True)

