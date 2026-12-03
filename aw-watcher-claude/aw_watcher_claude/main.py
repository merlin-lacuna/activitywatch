"""Record the active Claude conversation and the active Chrome profile in ActivityWatch."""

from __future__ import annotations

import argparse
import json
import logging
import os
import socket
import time
from pathlib import Path

from .chrome import ProfileList, build_profile_data
from .parse import PINNED, build_event_data, find_conversation, find_section
from .server import Bucket
from .window import CHROME_EXE, CLAUDE_EXE, WindowReader, active_window

log = logging.getLogger("aw-watcher-claude")

CLAUDE_BUCKET = ("aw-watcher-claude", "app.claude.conversation")
CHROME_BUCKET = ("aw-watcher-chrome-profile", "app.chrome.profile")


def default_memory_file() -> Path:
    base = os.environ.get("LOCALAPPDATA") or str(Path.home())
    return Path(base) / "aw-watcher-claude" / "sections.json"


class SectionMemory:
    """Remembers the sidebar section in which each conversation was last seen.

    The sidebar hides the conversations of a collapsed section, so the watcher
    uses the remembered section for those conversations.
    """

    def __init__(self, path: Path) -> None:
        self._path = path
        try:
            self._sections = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self._sections = {}

    def get(self, url: str) -> str:
        return self._sections.get(url, "")

    def remember(self, url: str, section: str) -> None:
        if not section or section == PINNED or self._sections.get(url) == section:
            return
        self._sections[url] = section
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(json.dumps(self._sections, indent=1), encoding="utf-8")


def read_claude(reader: WindowReader, memory: SectionMemory, hwnd: int) -> dict | None:
    """Return the event data for the conversation in a Claude window, or None."""
    elements = reader.read(hwnd)
    conversation = find_conversation(elements)
    if conversation is None:
        return None
    memory.remember(conversation.value, find_section(elements))
    return build_event_data(elements, memory.get(conversation.value))


def read_chrome(reader: WindowReader, profiles: ProfileList, hwnd: int) -> dict | None:
    """Return the event data for the profile of a Chrome window, or None."""
    button = reader.read_chrome_profile_button(hwnd)
    if button is None:
        return None
    return build_profile_data(button[0], button[1], profiles.current())


def poll_once(reader: WindowReader, memory: SectionMemory, profiles: ProfileList) -> tuple[str, dict] | None:
    """Return the program of the active window and the event data, or None."""
    hwnd, program = active_window()
    if program == CLAUDE_EXE:
        data = read_claude(reader, memory, hwnd)
    elif program == CHROME_EXE:
        data = read_chrome(reader, profiles, hwnd)
    else:
        data = None
    return (program, data) if data is not None else None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--poll-time", type=float, default=5.0, help="seconds between two reads")
    parser.add_argument("--server", default="http://127.0.0.1:5600", help="address of ActivityWatch")
    parser.add_argument("--once", action="store_true", help="print one reading and exit")
    parser.add_argument("--verbose", action="store_true")
    # aw-qt passes --testing to the watchers that it starts in testing mode.
    parser.add_argument("--testing", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    reader = WindowReader()
    memory = SectionMemory(default_memory_file())
    profiles = ProfileList()

    if args.once:
        print(json.dumps(poll_once(reader, memory, profiles), indent=1))
        return

    hostname = socket.gethostname()
    buckets = {
        CLAUDE_EXE: Bucket(*CLAUDE_BUCKET, hostname, args.server),
        CHROME_EXE: Bucket(*CHROME_BUCKET, hostname, args.server),
    }
    log.info("Recording in buckets %s", ", ".join(bucket.id for bucket in buckets.values()))
    # Two readings with the same data that are at most this far apart become one event.
    pulsetime = args.poll_time * 2
    while True:
        started = time.monotonic()
        try:
            reading = poll_once(reader, memory, profiles)
            if reading is not None:
                program, data = reading
                buckets[program].heartbeat(data, pulsetime=pulsetime)
                log.debug("%s", data)
        except KeyboardInterrupt:
            raise
        except Exception as error:  # Keep recording after a failed read or a server restart.
            log.warning("Reading skipped: %s", error)
        time.sleep(max(0.5, args.poll_time - (time.monotonic() - started)))


if __name__ == "__main__":
    main()
