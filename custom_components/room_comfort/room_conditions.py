"""Window debounce and conservative room occupancy timers, without HA I/O."""


class RoomConditions:
    def __init__(self):
        self.open_since = {}
        self.closed_since = {}
        self.blocked_windows = set()
        self.bypassed_windows = set()
        self.resuming_windows = set()
        self.absent_since = None
        self.occupied = None
        self.next_check = None
        self.window_pending = False

    def _window_deadlines(self, windows, now, open_delay, close_delay, bypass_after):
        deadlines = []
        self.window_pending = False
        self.resuming_windows.clear()
        self.blocked_windows.intersection_update(windows)
        if bypass_after is None:
            self.bypassed_windows.clear()
        else:
            self.bypassed_windows.intersection_update(windows)
        for entity_id in self.open_since.keys() - windows.keys():
            del self.open_since[entity_id]
        for entity_id in self.closed_since.keys() - windows.keys():
            del self.closed_since[entity_id]
        for entity_id, value in windows.items():
            if value != "on":
                self.open_since.pop(entity_id, None)
            if value != "off":
                self.closed_since.pop(entity_id, None)
            if value == "off":
                if entity_id not in self.blocked_windows and entity_id not in self.bypassed_windows:
                    continue
                deadline = self.closed_since.setdefault(entity_id, now) + close_delay
                if now >= deadline:
                    self.bypassed_windows.discard(entity_id)
                    self.blocked_windows.discard(entity_id)
                    self.closed_since.pop(entity_id, None)
                else:
                    deadlines.append(deadline)
                    if entity_id in self.blocked_windows:
                        self.resuming_windows.add(entity_id)
                continue
            if value != "on":
                self.blocked_windows.add(entity_id)
                continue
            if entity_id in self.bypassed_windows:
                self.blocked_windows.discard(entity_id)
                continue
            opened_since = self.open_since.setdefault(entity_id, now)
            if opened_since > now:
                opened_since = self.open_since[entity_id] = now
            if bypass_after is not None:
                deadline = opened_since + bypass_after
                if now >= deadline:
                    self.blocked_windows.discard(entity_id)
                    self.bypassed_windows.add(entity_id)
                    continue
                deadlines.append(deadline)
            if entity_id not in self.blocked_windows:
                deadline = opened_since + open_delay
                if now >= deadline:
                    self.blocked_windows.add(entity_id)
                else:
                    deadlines.append(deadline)
                    self.window_pending = True
        return deadlines

    def evaluate(self, *, windows, presence, now, mode, window_delay,
                 pause_heat, pause_cool, heat_minutes, cool_minutes,
                 window_close_delay=0, room_windows=None, window_bypass_after=None):
        deadlines = self._window_deadlines(windows, now, window_delay, window_close_delay, window_bypass_after)
        window_blocked = bool(self.blocked_windows.intersection(windows if room_windows is None else room_windows))
        values = list(presence.values())
        self.occupied = True if "on" in values else False if values and all(v == "off" for v in values) else None
        if self.occupied is False:
            if self.absent_since is None:
                self.absent_since = now
        else:
            # Unknown presence preserves comfort and resets the absence timer.
            self.absent_since = None
        empty_blocked = False
        pause = (mode == "heat" and pause_heat) or (mode == "cool" and pause_cool)
        if pause and self.absent_since is not None:
            delay = heat_minutes if mode == "heat" else cool_minutes
            deadline = self.absent_since + delay * 60
            if now >= deadline:
                empty_blocked = True
            else:
                deadlines.append(deadline)
        self.next_check = min(deadlines) if deadlines else None
        return "window_open" if window_blocked else "room_unoccupied" if empty_blocked else None
