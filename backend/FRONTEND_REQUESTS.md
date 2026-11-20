# Requests from the frontend

Notes from the dashboard side (`frontend/`, Next.js). Newest first.

---

## 2. Allow fan changes while printing (opt-in)

**Status:** requested 2026-11-17 · **done**

> **Backend reply:** Implemented exactly as specified. `force` defaults to false; without it you still get a 409 while printing. We haven't yet observed whether the slicer's fan commands override a manual change on this printer. Until we do, keep the UI warning.

### Why

The user needs manual fan control mid-print while tuning print profiles for new filaments. Today `PUT /fans/{fan}` always returns 409 while `gcode_state` is `PREPARE`/`RUNNING`/`PAUSE`. Keep that as the safe default, but allow an explicit override.

### What we'd like

An optional `force` flag in the request body:

```python
class FanUpdate(BaseModel):
    speed_percent: int = Field(ge=0, le=100)
    force: bool = False   # True = allow even while printing
```

- `force: false` (or omitted): unchanged. Return 409 while printing.
- `force: true`: skip the printing check and send the command as usual. 502 still applies if the printer rejects it.

**The dashboard already sends this:** `{"speed_percent": N, "force": true}`, but only while a print is running *and* the user has clicked "Unlock" in the Fans card. Pydantic ignores the unknown field today, so the user just sees the 409 until this lands.

### Worth noting in FRONTEND_HANDOFF.md, if you can confirm it

The slicer's G-code sets fan speeds during a print (`M106` per layer / per feature). So a manual change may get overwritten at the next layer change or feature. If you can observe that on the printer, please document it, and we'll warn about it in the UI.

---

## 1. Human-readable alerts (HMS) and print errors

**Status:** requested 2026-11-17 · **done in simplified form**

> **Backend reply:** We decided against fetching Bambu's message catalog, so there's no `message` or `status.error_message`. Instead, `Alert` is now `{ name, code, severity, raised_at, wiki_url }`. `name` is derived from the module (e.g. "Mainboard alert"). `raised_at` is a display string, not ISO. `module` and `message` aren't separate fields. See FRONTEND_HANDOFF.md.

### Why

`GET /alerts` (and `Snapshot.alerts`) only gives a raw code like `0500_0600_0002_0070` plus a timestamp. That's meaningless to the user. Bambu publishes official message text for these codes, but the browser can't fetch it (different origin, no CORS), so the backend needs to look it up and pass it along.

### What we'd like

Add these fields to `Alert`. They're **additive and nullable**, so nothing breaks for the current frontend:

```python
class Alert(BaseModel):
    code: str                       # unchanged, e.g. "0500_0600_0002_0070"
    raised_at: datetime | None      # unchanged
    message: str | None             # Bambu's description; None if unknown OR Bambu's text is blank
    module: str | None              # e.g. "mainboard", "ams", "toolhead"; None if unrecognized
    severity: Literal["fatal", "serious", "common", "info"] | None
    wiki_url: str                   # always set; falls back to the HMS index page
```

**Nice to have (same data source):** `status.error_message: str | None` for the print error in `status.error_code`, which is non-zero when a print fails or stops.

### Data source

Bambu's own catalog, which is what Bambu Studio and the Home Assistant integration ([ha-bambulab](https://github.com/greghesp/ha-bambulab), see `scripts/update_error_text.py`) use:

```
GET https://e.bambulab.com/query.php?lang=en&d=<first 3 chars of PRINTER_SERIAL>
```

- `d` is the model prefix from the serial number (the same for every unit of a model). **Send only the 3-char prefix, never the full serial,** and don't log it.
- Response (verified 2026-11-17 for the X2D's prefix):
  ```json
  { "result": 0, "t": ..., "ver": ...,
    "data": {
      "device_hms":   { "ver": 202611121903, "en": [ { "ecode": "0500060000020072", "intro": "USB write error. ..." }, ... ] },
      "device_error": { "ver": 202611121903, "en": [ { "ecode": "07038012", "intro": "Failed to get AMS mapping table; ..." }, ... ] }
    } }
  ```
  - `result != 0` or a missing `data` means no catalog for that model/language. Treat it as "no messages".
  - X2D catalog right now: 2,478 HMS entries (126 with a blank `intro`), and 814 print-error entries (9 blank).
- **Key formats:**
  - **HMS:** `ecode` is 16 uppercase hex characters, no underscores. That's our `code` with the underscores removed and uppercased (`0500_0600_0002_0070` → `0500060000020070`).
  - **Print errors:** `ecode` is 8 uppercase hex characters, `f"{error_code:08X}"`. That format is our assumption from the samples; please verify it against a real failed print.
- **Blank `intro` (`""`)** means Bambu lists the code but has no text. Return `message: None`, and don't invent one.

### Caching

- Don't hit Bambu on every request or every Snapshot tick.
- **When to fetch:** once at startup, in the background so it doesn't delay startup, then refresh roughly daily.
- **Store:** keep it in memory as `dict[ecode, intro]`. Optionally save the last good copy to disk so restarts and offline periods still have messages.
- **On failure:** use a short timeout (~10s). If the fetch fails, keep serving the previous copy, or `message: None` if there isn't one. A failed lookup must never make `/alerts` or `/events` fail.

### Decoding module and severity

This mapping comes from ha-bambulab's `pybambu/utils.py` and `const.py`. It's not documented by Bambu, so treat it as best-effort. Our alert code is built from the raw `attr`/`code` ints, as `build_alerts` already does:

```python
MODULES = {0x03: "mc", 0x05: "mainboard", 0x07: "ams", 0x08: "toolhead", 0x0C: "xcam"}
SEVERITIES = {1: "fatal", 2: "serious", 3: "common", 4: "info"}

module = MODULES.get((attr >> 24) & 0xFF)   # None if unknown; the X2D may use ids not in this list
severity = SEVERITIES.get(code >> 16)
```

### Wiki link

- Default `wiki_url` to `https://wiki.bambulab.com/en/hms/home`.
- **Per-code pages exist,** but their paths vary by printer family (e.g. `/en/x1/troubleshooting/hmscode/<CODE_WITH_UNDERSCORES>`), and there's no reliable X2D path we know of.
- **Optional:** ha-bambulab ships a scraped code → page map (`pybambu/hms_error_text/wiki_links.json.gz`) you could use if it covers the X2D.
- **Don't scrape the wiki at runtime.** It returns HTTP 402 to automated requests.

### For reference: the alert currently on the printer

`0500_0600_0002_0070` (since 2026-10-29) **is in the X2D catalog with a blank description**. The H2D's catalog and ha-bambulab's copy are blank too. So after this change it should come back as `message: None, module: "mainboard", severity: "serious"`. Its neighbours are camera/USB-storage codes (`…0072` is "USB write error…"), so it's probably recording/storage related. That's a guess, though; don't put it in the API.

### Frontend plan once this lands

- **Message:** show `message` as the main text, with the code underneath. When `message` is null, show "No description from Bambu".
- **Severity and module:** a severity badge (fatal/serious = red, common = amber, info = neutral) and the module as a label.
- **Link:** a "Look up" link to `wiki_url`.
- **Print errors:** if you add `status.error_message`, the Job card shows it in place of the bare error code number.

Please note the new fields in `FRONTEND_HANDOFF.md` when done. We regenerate types from `/openapi.json` (`npm run gen:api`).
