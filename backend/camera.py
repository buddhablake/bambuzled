"""Printer camera: RTSPS from the X2D, re-served as JPEG frames for the browser.

The X2D streams RTSPS (RTSP over TLS, self-signed cert) on port 322 once
"LAN Only Liveview" is enabled on the touchscreen. Browsers can't play that,
so one ffmpeg process reads it and writes a stream of JPEGs to stdout. We keep
the latest frame and fan it out to every viewer (MJPEG) and to snapshots.

Read-only: nothing here sends commands to the printer.

The printer allows only a few camera connections (Bambu Studio / Handy count
too), so there is at most one ffmpeg, it starts on demand, and it stops once
nobody has watched for IDLE_STOP_S.
"""

import logging
import shutil
import subprocess
import threading
import time
from collections import deque
from urllib.parse import quote

log = logging.getLogger("bambuzled.camera")

FPS = 10
WIDTH = 1280  # scaled down from the camera's native size to keep CPU and bandwidth low
JPEG_QUALITY = 5  # ffmpeg -q:v, 2 (best) .. 31 (worst)
IDLE_STOP_S = 30
FIRST_FRAME_TIMEOUT_S = 15
RESTART_BACKOFF_S = 5
# The printer can keep the connection open but stop sending video (seen on the
# X2D once Bambu Studio's live view closes). ffmpeg doesn't notice, so we do.
STALL_S = 10


class CameraError(Exception):
    pass


class Camera:
    def __init__(self, ip: str, access_code: str, ffmpeg: str | None = None, url: str | None = None):
        # The access code is the RTSP password. It's never logged; note it does
        # appear in ffmpeg's command line (visible in `ps` on this machine).
        self._url = url or f"rtsps://bblp:{quote(access_code, safe='')}@{ip}:322/streaming/live/1"
        self._ffmpeg = ffmpeg or shutil.which("ffmpeg")
        self._lock = threading.Lock()
        self._new_frame = threading.Condition(self._lock)
        self._proc: subprocess.Popen | None = None
        self._frame: bytes | None = None
        self._frame_seq = 0
        self._frame_at = 0.0
        self._viewers = 0
        self._last_used = 0.0
        self._started_at = 0.0
        self._error: str | None = None
        self._stopping = False
        self._skip_tls_verify = True
        threading.Thread(target=self._watchdog, daemon=True, name="camera-watchdog").start()

    # --- process management ---

    def _running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _ensure_started(self) -> None:
        """Start ffmpeg if it isn't running. Caller holds the lock."""
        self._last_used = time.monotonic()
        if self._running():
            return
        if not self._ffmpeg:
            raise CameraError("ffmpeg isn't installed (brew install ffmpeg)")
        if time.monotonic() - self._started_at < RESTART_BACKOFF_S:
            raise CameraError(self._error or "Camera is restarting")
        cmd = [
            self._ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin",
            "-rtsp_transport", "tcp", "-timeout", "10000000",  # 10 s socket timeout (µs)
            # The printer's certificate is self-signed, and ffmpeg 9 verifies by default.
            *(["-tls_verify", "0"] if self._skip_tls_verify else []),
            "-i", self._url,
            "-an", "-vf", f"fps={FPS},scale='min({WIDTH},iw)':-2",
            "-q:v", str(JPEG_QUALITY), "-f", "mjpeg", "pipe:1",
        ]
        self._started_at = time.monotonic()
        self._frame = None
        self._error = None
        self._proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
        proc = self._proc
        threading.Thread(target=self._read_frames, args=(proc,), daemon=True, name="camera-reader").start()
        log.info("Camera stream started")

    def _read_frames(self, proc: subprocess.Popen) -> None:
        stderr_tail: deque[str] = deque(maxlen=5)
        stderr_reader = threading.Thread(target=lambda: stderr_tail.extend(
            l.decode(errors="replace").strip() for l in proc.stderr), daemon=True)
        stderr_reader.start()

        buf = bytearray()
        while chunk := proc.stdout.read1(65536):
            buf += chunk
            # ffmpeg's mjpeg output is back-to-back JPEGs: FFD8 ... FFD9. Inside the
            # image data 0xFF is always byte-stuffed, so FFD9 only marks the end.
            while (start := buf.find(b"\xff\xd8")) != -1 and (end := buf.find(b"\xff\xd9", start + 2)) != -1:
                frame = bytes(buf[start:end + 2])
                del buf[:end + 2]
                with self._new_frame:
                    self._frame = frame
                    self._frame_seq += 1
                    self._frame_at = time.monotonic()
                    self._new_frame.notify_all()
            if len(buf) > 8 * 1024 * 1024:  # garbage; don't grow forever
                buf.clear()

        proc.wait()
        stderr_reader.join(timeout=1)
        with self._new_frame:
            if not self._stopping and proc is self._proc:
                detail = " / ".join(stderr_tail) or f"ffmpeg exited with code {proc.returncode}"
                if self._skip_tls_verify and "tls_verify" in detail:
                    # Older ffmpeg (e.g. Debian's 7.x) rejects the option for RTSPS, and
                    # doesn't verify certificates anyway, so restart right away without it.
                    log.info("ffmpeg doesn't support -tls_verify; retrying without it")
                    self._skip_tls_verify = False
                    self._started_at = 0.0
                    self._ensure_started()
                    self._new_frame.notify_all()
                    return
                self._error = self._explain(detail.replace(self._url, "<camera url>"))
                log.warning("Camera stream stopped: %s", self._error)
            self._new_frame.notify_all()

    @staticmethod
    def _explain(detail: str) -> str:
        lowered = detail.lower()
        if "connection refused" in lowered:
            return "Printer refused the camera connection. Is LAN Only Liveview on? (" + detail + ")"
        if "401" in lowered or "unauthorized" in lowered:
            return "Printer rejected the access code (" + detail + ")"
        if "timed out" in lowered or "timeout" in lowered:
            return "Camera connection timed out (" + detail + ")"
        return detail

    def _watchdog(self) -> None:
        while True:
            time.sleep(2)
            with self._lock:
                if not self._running():
                    continue
                now = time.monotonic()
                if self._viewers == 0 and now - self._last_used > IDLE_STOP_S:
                    log.info("Camera idle; stopping stream")
                    self._terminate()
                elif now - max(self._frame_at, self._started_at) > STALL_S:
                    got_video = self._frame_at > self._started_at
                    self._error = (
                        "The printer stopped sending video." if got_video else
                        "Connected to the camera, but the printer isn't sending video."
                    ) + " On the X2D this can happen when Bambu Studio's live view isn't open."
                    log.warning("Camera stalled; stopping stream: %s", self._error)
                    self._terminate(keep_error=True)
                    self._new_frame.notify_all()

    def _terminate(self, keep_error: bool = False) -> None:
        """Caller holds the lock. `keep_error` keeps the stall message for the next request to report."""
        if self._proc and self._proc.poll() is None:
            self._stopping = True
            self._proc.terminate()
            try:
                self._proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self._proc.kill()
            self._stopping = False
        self._proc = None
        self._frame = None
        if not keep_error:
            self._error = None

    # --- public ---

    def stop(self) -> None:
        with self._lock:
            self._terminate()

    def snapshot(self) -> bytes:
        """The latest frame, starting the stream and waiting for a first frame if needed."""
        with self._new_frame:
            self._ensure_started()
            deadline = time.monotonic() + FIRST_FRAME_TIMEOUT_S
            while self._frame is None:
                if not self._running():
                    raise CameraError(self._error or "Camera stream stopped")
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise CameraError("No picture from the camera yet. Is LAN Only Liveview on?")
                self._new_frame.wait(remaining)
            return self._frame

    def status(self) -> tuple[bool, str | None]:
        """(streaming, last error). Read-only: doesn't start the camera or count as watching."""
        with self._lock:
            return self._running(), self._error

    def latest(self) -> tuple[int, bytes | None, bool]:
        """(frame number, latest frame, still running). Cheap; for polling from async code."""
        with self._lock:
            self._last_used = time.monotonic()
            return self._frame_seq, self._frame, self._running()

    def add_viewer(self) -> None:
        with self._lock:
            self._viewers += 1

    def remove_viewer(self) -> None:
        with self._lock:
            self._viewers -= 1
            self._last_used = time.monotonic()
