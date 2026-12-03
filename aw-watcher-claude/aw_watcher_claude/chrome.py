"""Find the Chrome profile that owns a Chrome window.

Every Chrome window has a profile button in its toolbar. The watcher reads the
text of that button and matches the text with the list of profiles that Chrome
stores in its "Local State" file.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

# A profile with a company account has the description "Alex (example.com)":
# the first name of the account owner, then the profile name in brackets.
_DESCRIPTION = re.compile(r"^(?P<first_name>.*) \((?P<profile>.*)\)$")


@dataclass(frozen=True)
class Profile:
    folder: str  # for example "Profile 4"
    name: str  # the name that Chrome shows in its profile menu
    account: str = ""  # email address of the Google account
    owner: str = ""  # full name of the owner of the Google account


def parse_local_state(text: str) -> list[Profile]:
    """Read the profile list from the content of Chrome's "Local State" file."""
    info = json.loads(text).get("profile", {}).get("info_cache", {})
    return [
        Profile(
            folder=folder,
            name=entry.get("name", ""),
            account=entry.get("user_name", ""),
            owner=entry.get("gaia_name", ""),
        )
        for folder, entry in info.items()
    ]


def match_profile(button_name: str, description: str, profiles: list[Profile]) -> Profile | None:
    """Return the profile that belongs to the text of a profile button."""
    described = _DESCRIPTION.match(description or "")
    if described:
        candidates = [p for p in profiles if p.name == described["profile"]]
        if len(candidates) > 1:
            first_name = described["first_name"]
            candidates = [p for p in candidates if p.owner.split(" ")[0] == first_name]
    else:
        candidates = [p for p in profiles if p.name == button_name]
    return candidates[0] if len(candidates) == 1 else None


def build_profile_data(button_name: str, description: str, profiles: list[Profile]) -> dict:
    """Build the data of one ActivityWatch event for the active Chrome window."""
    profile = match_profile(button_name, description, profiles)
    if profile is None:
        return {"app": "Chrome", "profile": description or button_name, "account": "", "folder": ""}
    return {
        "app": "Chrome",
        "profile": profile.name,
        "account": profile.account,
        "folder": profile.folder,
    }


def default_local_state() -> Path:
    base = os.environ.get("LOCALAPPDATA") or str(Path.home())
    return Path(base) / "Google" / "Chrome" / "User Data" / "Local State"


class ProfileList:
    """Keeps the profile list current: reads the file again after Chrome changes the file."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path or default_local_state()
        self._modified = None
        self._profiles: list[Profile] = []

    def current(self) -> list[Profile]:
        try:
            modified = self._path.stat().st_mtime
            if modified != self._modified:
                self._profiles = parse_local_state(self._path.read_text(encoding="utf-8"))
                self._modified = modified
        except (OSError, ValueError):
            pass
        return self._profiles
