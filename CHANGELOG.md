# Changelog

## Unreleased

- Add an optional prolonged-open window bypass with a Home Assistant notification and automatic rearming after closure.

- Show the last Zigbee contact for radiators with an enabled Zigbee2MQTT Last seen sensor in the full room card.
- Add selective radiator pauses and an optional cooling pause for room-wide window contacts. A confirmed closed contact now waits 30 seconds before resuming by default. Set the close delay to zero for immediate recovery.

## 0.5.0

- First versioned GitHub release, with MIT licensing and install/source ZIP assets.

- Public HACS custom-repository installation, badges, dashboard examples and support documentation.
- Global outdoor sensor and heating/cooling thresholds, per-room overrides or opt-out, hysteresis and stale-reading handling.
- Door/window opening debounce, with a default continuous-open delay of 10 seconds; unknown contacts still pause immediately.
- Room occupancy sensors with independent heating and cooling absence timers. Manual Coming home bypasses occupancy pauses; windows and outdoor gates still apply.
- Compact room controls and status tiles, with visual editors and grid examples.
- Public blueprint imports and a CI frontend-dependency fix.

Upgrading: outdoor control starts disabled. Existing windows now use the default
10-second delay unless configured otherwise; choose zero for immediate pause.
Room presence restrictions apply only after you select sensors. Review room
presence settings for pet comfort. All existing heating/cooling targets are kept.

## 0.4.0

- Separate Home/Away/Vacation cooling targets and a Heat/Cool coming-home selector.
- Cool remains visible with setup guidance when AC is not assigned.
- Four automation blueprints and dashboard shortcuts.

## 0.3.0

- PID radiator control with bounded native TRV target trimming.
- Household presence, Away/Vacation targets and manual Coming home controls.
