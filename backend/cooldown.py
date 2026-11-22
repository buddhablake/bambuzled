"""Chamber cooldown: both chamber fans at 100% for a set time, then back to their previous speeds.

Meant for after a print (e.g. PETG). It runs here rather than in the browser so
closing the dashboard can't leave the fans running. The timer is saved to disk,
so a backend restart resumes it instead of forgetting to turn the fans back.

If a print starts, the cooldown is dropped without touching the fans (the print
controls them). If setting the fans back fails (e.g. printer briefly offline),
it keeps retrying every tick until it succeeds.
"""

import json
import logging
import threading
import time
from collections.abc import Callable
from pathlib import Path

from pydantic import BaseModel

log = logging.getLogger("bambuzled.cooldown")

CHAMBER_FANS = ("chamber_left", "chamber_right")
MAX_MINUTES = 60  # cap on the total remaining time, however many times it's extended
STATE_FILE = Path(__file__).parent / "data" / "cooldown.json"


class CooldownStatus(BaseModel):
    remaining_seconds: int  # 0 while setting the fans back
    total_seconds: int  # full length including extensions, for a progress bar


class CooldownError(Exception):
    pass


class Cooldown:
    def __init__(self, set_speed: Callable[[str, int], bool], state_file: Path = STATE_FILE):
        self._set_speed = set_speed  # (fan name, percent) -> printer accepted it
        self._file = state_file
        self._lock = threading.Lock()
        # {"ends_at": unix time, "total_s": int, "restore": {fan: percent}} or None
        self._state: dict | None = self._load()

    # --- persistence ---

    def _load(self) -> dict | None:
        try:
            return json.loads(self._file.read_text())
        except (OSError, ValueError):
            return None

    def _save(self) -> None:
        if self._state is None:
            self._file.unlink(missing_ok=True)
            return
        self._file.parent.mkdir(exist_ok=True)
        tmp = self._file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._state))
        tmp.replace(self._file)

    # --- internals (caller holds the lock) ---

    def _restore(self) -> bool:
        """Set the chamber fans back. True once both were accepted."""
        restore = self._state["restore"]
        ok = all([self._set_speed(fan, restore.get(fan, 0)) for fan in CHAMBER_FANS])
        if ok:
            log.info("Cooldown finished; chamber fans set back to %s", restore)
            self._state = None
            self._save()
        return ok

    # --- public ---

    def status(self) -> CooldownStatus | None:
        with self._lock:
            if self._state is None:
                return None
            remaining = max(0, round(self._state["ends_at"] - time.time()))
            return CooldownStatus(remaining_seconds=remaining, total_seconds=self._state["total_s"])

    def start_or_extend(self, minutes: int, current: dict[str, int | None]) -> CooldownStatus:
        """Start a cooldown, or add `minutes` to the running one. `current` = the fans' speeds now."""
        with self._lock:
            now = time.time()
            if self._state is None:
                sent = []
                for fan in CHAMBER_FANS:
                    if not self._set_speed(fan, 100):
                        for f in sent:  # don't leave one fan stuck at 100%
                            self._set_speed(f, current.get(f) or 0)
                        raise CooldownError("Printer did not accept the fan command")
                    sent.append(fan)
                self._state = {"ends_at": now, "total_s": 0,
                               "restore": {fan: current.get(fan) or 0 for fan in CHAMBER_FANS}}
            base = max(self._state["ends_at"], now)  # an overdue cooldown extends from now
            ends_at = min(base + minutes * 60, now + MAX_MINUTES * 60)
            self._state["total_s"] += round(ends_at - base)
            self._state["ends_at"] = ends_at
            self._save()
            log.info("Cooldown running until %s", time.strftime("%H:%M:%S", time.localtime(ends_at)))
        return self.status()

    def stop(self) -> None:
        """End now and set the fans back. If that fails, the next tick retries."""
        with self._lock:
            if self._state is None:
                return
            self._state["ends_at"] = time.time()
            self._save()
            if not self._restore():
                raise CooldownError("Printer did not accept the fan command; will keep retrying")

    def cancel(self, reason: str) -> None:
        """Forget the cooldown without touching the fans (someone else is controlling them now)."""
        with self._lock:
            if self._state is not None:
                log.info("Cooldown cancelled: %s", reason)
                self._state = None
                self._save()

    def tick(self, printing: bool) -> None:
        """Called about once a second while connected to the printer."""
        if printing:
            self.cancel("a print started")
            return
        with self._lock:
            if self._state is not None and time.time() >= self._state["ends_at"]:
                self._restore()
