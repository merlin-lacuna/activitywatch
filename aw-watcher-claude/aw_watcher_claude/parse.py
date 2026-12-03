"""Turn a snapshot of the Claude window into the data for one ActivityWatch event.

The functions in this module take plain values, so the tests can run without
the Claude app or Windows.
"""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import urlparse

# UI Automation control type ids.
DOCUMENT = 50030
RADIO_BUTTON = 50013

CLAUDE_HOST = "claude.ai"
TITLE_SUFFIXES = (" - Claude Code", " - Claude")
# The sidebar lists a pinned conversation under this heading instead of under
# the section that the conversation belongs to.
PINNED = "Pinned"
# First part of the web address of a conversation -> name of the tab.
TAB_BY_PATH = {"epitaxy": "Code", "chat": "Chat", "cowork": "Cowork"}


@dataclass(frozen=True)
class Element:
    """One element of the Claude window, in the order of the screen."""

    control_type: int
    name: str = ""
    value: str = ""
    aria: str = ""
    role: str = ""


def parse_aria(aria: str) -> dict[str, str]:
    """Parse 'checked=true;current=page' into a dictionary."""
    result = {}
    for part in (aria or "").split(";"):
        key, sep, value = part.partition("=")
        if sep:
            result[key.strip()] = value.strip()
    return result


def strip_title(title: str) -> str:
    """Remove the app name that the Claude app adds to the end of a page title."""
    for suffix in TITLE_SUFFIXES:
        if title.endswith(suffix):
            return title[: -len(suffix)].strip()
    return title.strip()


def split_section(section: str) -> list[str]:
    """Split 'WORK | ACME' into ['WORK', 'ACME']."""
    return [level.strip() for level in section.split("|") if level.strip()]


def find_conversation(elements: list[Element]) -> Element | None:
    """Return the document element that shows a claude.ai page."""
    for element in elements:
        if element.control_type == DOCUMENT and urlparse(element.value).hostname == CLAUDE_HOST:
            return element
    return None


def find_mode(elements: list[Element]) -> str:
    """Return the name of the selected mode switch in the sidebar ('Code' or 'Claude')."""
    for element in elements:
        if element.control_type == RADIO_BUTTON and parse_aria(element.aria).get("checked") == "true":
            return element.name
    return ""


def find_section(elements: list[Element]) -> str:
    """Return the sidebar heading above the conversation that is open.

    The sidebar marks the open conversation with aria-current="page". The
    result is an empty string when the sidebar does not show the conversation,
    for example when its section is collapsed.
    """
    heading = ""
    for element in elements:
        if element.role == "main":
            # The sidebar ends where the main part of the page starts.
            break
        if element.role == "heading":
            heading = element.name.strip()
        elif element.role in ("link", "button") and parse_aria(element.aria).get("current") == "page":
            return heading
    return ""


def find_project(elements: list[Element]) -> str:
    """Return the name of the Claude Project of a Chat conversation.

    The top of a Chat page shows "Project name / Conversation title". The
    Project name is a link in the toolbar with the name "Page tools".
    """
    in_toolbar = False
    for element in elements:
        if element.role == "toolbar":
            in_toolbar = element.name == "Page tools"
        elif in_toolbar and element.role == "link":
            return element.name.strip()
        elif in_toolbar and element.role == "heading":
            break
    return ""


def tab_name(url: str, mode: str) -> str:
    """Name the tab of the Claude app: Chat, Cowork or Code."""
    segments = [segment for segment in urlparse(url).path.split("/") if segment]
    if segments and segments[0] in TAB_BY_PATH:
        return TAB_BY_PATH[segments[0]]
    return mode


def choose_section(seen: str, remembered: str) -> str:
    """Pick the section to record from the sidebar value and the remembered value."""
    if seen and seen != PINNED:
        return seen
    return remembered or seen


def build_event_data(elements: list[Element], remembered_section: str = "") -> dict | None:
    """Build the data of one ActivityWatch event, or None when no conversation is open."""
    conversation = find_conversation(elements)
    if conversation is None:
        return None
    url = conversation.value
    mode = find_mode(elements)
    section = choose_section(find_section(elements), remembered_section)
    data = {
        "app": "Claude",
        "title": strip_title(conversation.name),
        "tab": tab_name(url, mode),
        "section": section,
        "project": find_project(elements),
        "url": url,
    }
    for number, level in enumerate(split_section(section), start=1):
        data[f"section_{number}"] = level
    return data
