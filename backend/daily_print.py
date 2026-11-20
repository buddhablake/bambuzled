"""Print of the day: one random MakerWorld model per day, via FetchLayer's API.

FetchLayer (https://fetchlayer.dev/makerworld-api) is an unofficial, paid
third-party API over MakerWorld. It bills one credit per results page, so we
make at most one search per day (plus one cover download) and cache the pick on
disk so backend restarts (`--reload`) don't reroll it or spend more credits.

FetchLayer has no "random" endpoint and search needs a query, so we search a
random topic sorted by trending and pick a random printable result.
"""

import json
import logging
import random
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

from pydantic import BaseModel

log = logging.getLogger("bambuzled.daily_print")

API_BASE = "https://api.fetchlayer.dev/makerworld"
DATA_DIR = Path(__file__).parent / "data"
STATE_FILE = DATA_DIR / "daily_print.json"
COVER_FILE = DATA_DIR / "daily_print_cover"
TIMEOUT_S = 30
RETRY_AFTER_FAILURE_S = 60 * 60  # don't hammer FetchLayer if it (or the key) is broken
HISTORY_SIZE = 60  # skip models picked in roughly the last two months

TOPICS = [
    "desk organizer", "cable management", "planter", "articulated", "fidget", "lamp",
    "headphone stand", "phone stand", "gridfinity", "wall mount", "kitchen gadget",
    "tool holder", "toy", "puzzle", "vase", "board game", "keychain", "multicolor",
    "print in place", "garden", "bathroom", "storage box", "pen holder", "figurine",
    "desk toy", "workshop", "camera mount", "plant pot", "coaster", "hook",
]


class DailyPrint(BaseModel):
    picked_on: date
    topic: str  # the random search topic it came from
    model_id: str
    title: str
    url: str
    designer_name: str | None
    designer_url: str | None
    license: str | None
    likes: int | None
    downloads: int | None
    prints: int | None
    has_cover: bool  # True when GET /daily-print/cover will serve an image


class DailyPrintError(Exception):
    pass


def _get(d: dict, *keys):
    """First non-None value among `keys` (FetchLayer's docs and examples disagree on field names)."""
    for k in keys:
        if d.get(k) is not None:
            return d[k]
    return None


def _as_int(v) -> int | None:
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def parse_model(m: dict, topic: str, today: date) -> DailyPrint:
    model_id = str(_get(m, "modelId", "id") or "")
    designer = m.get("designer")
    if isinstance(designer, dict):
        designer_name = _get(designer, "name", "handle")
        designer_url = _get(designer, "profileUrl", "url")
        if not designer_url and designer.get("handle"):
            designer_url = f"https://makerworld.com/en/@{designer['handle']}"
    else:
        designer_name, designer_url = designer or None, None
    stats = m.get("stats") if isinstance(m.get("stats"), dict) else m
    return DailyPrint(
        picked_on=today,
        topic=topic,
        model_id=model_id,
        title=m.get("title") or "Untitled model",
        url=_get(m, "modelUrl", "url") or f"https://makerworld.com/en/models/{model_id}",
        designer_name=designer_name,
        designer_url=designer_url,
        license=m.get("license"),
        likes=_as_int(_get(stats, "likeCount", "likes")),
        downloads=_as_int(_get(stats, "downloadCount", "downloads")),
        prints=_as_int(_get(stats, "printCount", "prints")),
        has_cover=False,
    )


class DailyPrintService:
    def __init__(self, api_key: str | None):
        self.api_key = api_key
        self.lock = threading.Lock()
        self.last_failure = 0.0
        self.state = self._load()  # {"current": DailyPrint dict, "cover_url": str, "history": [ids]}

    # --- persistence ---

    def _load(self) -> dict:
        try:
            return json.loads(STATE_FILE.read_text())
        except (OSError, ValueError):
            return {}

    def _save(self) -> None:
        DATA_DIR.mkdir(exist_ok=True)
        tmp = STATE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, indent=2, default=str))
        tmp.replace(STATE_FILE)

    # --- FetchLayer calls ---

    def _request(self, req: urllib.request.Request) -> bytes:
        req.add_header("Authorization", f"Bearer {self.api_key}")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as res:
                return res.read()
        except urllib.error.HTTPError as e:
            try:
                detail = json.loads(e.read()).get("error") or e.reason
            except ValueError:
                detail = e.reason
            raise DailyPrintError(f"FetchLayer returned {e.code}: {detail}") from e
        except (urllib.error.URLError, TimeoutError) as e:
            raise DailyPrintError(f"Couldn't reach FetchLayer: {e}") from e

    def _search(self, topic: str) -> list[dict]:
        body = json.dumps({"query": topic, "sortBy": "trending", "printableOnly": True, "limit": 30}).encode()
        req = urllib.request.Request(f"{API_BASE}/search-models", data=body, method="POST",
                                     headers={"Content-Type": "application/json"})
        try:
            return json.loads(self._request(req)).get("models") or []
        except ValueError as e:
            raise DailyPrintError("FetchLayer returned invalid JSON") from e

    def _download_cover(self, cover_url: str) -> bool:
        # The cover is on MakerWorld's image CDN; FetchLayer's /media proxies it.
        qs = urllib.parse.urlencode({"url": cover_url})
        try:
            data = self._request(urllib.request.Request(f"{API_BASE}/media?{qs}"))
        except DailyPrintError as e:
            log.warning("Daily print cover download failed: %s", e)
            return False
        DATA_DIR.mkdir(exist_ok=True)
        COVER_FILE.write_bytes(data)
        return True

    # --- public ---

    def current(self, today: date | None = None) -> DailyPrint:
        """Today's pick, fetching a new one if the cached pick is from an earlier day."""
        today = today or date.today()
        with self.lock:
            cached = self.state.get("current")
            if not (cached and cached.get("picked_on") == today.isoformat()):
                # Another process (e.g. a manual refresh) may have saved today's pick since we loaded.
                self.state = self._load() or self.state
                cached = self.state.get("current")
            if cached and cached.get("picked_on") == today.isoformat():
                return DailyPrint(**cached)
            try:
                return self._pick(today)
            except DailyPrintError as e:
                log.warning("Daily print refresh failed: %s", e)
                if cached:  # keep showing yesterday's rather than nothing
                    return DailyPrint(**cached)
                raise

    def refresh(self, today: date | None = None) -> DailyPrint:
        """Replace today's pick with a new one now (user asked; costs credits). On failure the old pick stays."""
        with self.lock:
            return self._pick(today or date.today(), manual=True)

    def _pick(self, today: date, manual: bool = False) -> DailyPrint:
        if not self.api_key:
            raise DailyPrintError("FETCHLAYER_API_KEY isn't set in backend/.env")
        # The automatic retry waits after a failure; a manual refresh always tries.
        if not manual and time.time() - self.last_failure < RETRY_AFTER_FAILURE_S:
            raise DailyPrintError("Last FetchLayer request failed; retrying later")

        history = self.state.get("history", [])
        try:
            topic = random.choice(TOPICS)
            models = [m for m in self._search(topic) if _get(m, "modelId", "id") and m.get("isPrintable", True)]
            if not models:
                raise DailyPrintError(f"No printable models found for '{topic}'")
            fresh = [m for m in models if str(_get(m, "modelId", "id")) not in history] or models
            raw = random.choice(fresh)
        except DailyPrintError:
            self.last_failure = time.time()
            raise

        pick = parse_model(raw, topic, today)
        cover_url = _get(raw, "coverUrl", "cover", "thumbnail")
        pick.has_cover = bool(cover_url) and self._download_cover(cover_url)

        self.state = {
            "current": pick.model_dump(mode="json"),
            "history": ([pick.model_id] + [h for h in history if h != pick.model_id])[:HISTORY_SIZE],
        }
        self._save()
        log.info("Picked daily print %s (%s) from topic '%s'", pick.model_id, pick.title, topic)
        return pick
