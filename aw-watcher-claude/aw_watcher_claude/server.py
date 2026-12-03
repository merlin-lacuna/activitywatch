"""Send events to the ActivityWatch server on this PC."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from datetime import datetime, timezone

CLIENT_NAME = "aw-watcher-claude"


class Bucket:
    """One named list of events in ActivityWatch."""

    def __init__(self, name: str, event_type: str, hostname: str, base_url: str) -> None:
        self.hostname = hostname
        self.event_type = event_type
        self.id = f"{name}_{hostname}"
        self._api = f"{base_url}/api/0"
        self._created = False

    def _post(self, path: str, body: dict) -> None:
        request = urllib.request.Request(
            self._api + path,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            urllib.request.urlopen(request, timeout=10).close()
        except urllib.error.HTTPError as error:
            # The server answers 304 when the bucket already exists.
            if error.code != 304:
                raise

    def heartbeat(self, data: dict, pulsetime: float) -> None:
        """Record that `data` is true now.

        The server merges this event with the previous event when both events
        have the same data and are at most `pulsetime` seconds apart.
        """
        try:
            if not self._created:
                self._post(
                    f"/buckets/{self.id}",
                    {"client": CLIENT_NAME, "type": self.event_type, "hostname": self.hostname},
                )
                self._created = True
            event = {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "duration": 0,
                "data": data,
            }
            self._post(f"/buckets/{self.id}/heartbeat?pulsetime={pulsetime}", event)
        except Exception:
            # Create the bucket again after a restart of the server.
            self._created = False
            raise
