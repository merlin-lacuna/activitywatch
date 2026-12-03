from aw_watcher_claude.parse import (
    DOCUMENT,
    RADIO_BUTTON,
    Element,
    build_event_data,
    choose_section,
    find_project,
    find_section,
    parse_aria,
    split_section,
    strip_title,
    tab_name,
)

TEXT, BUTTON, LINK = 50020, 50000, 50005
CODE_URL = "https://claude.ai/epitaxy/local_00000001"


def heading(name):
    return Element(TEXT, name, aria="level=3", role="heading")


def link(name, current=False):
    return Element(LINK, name, aria="current=page" if current else "expanded=false", role="link")


def window(sidebar, title="Time tracking app - Claude Code", url=CODE_URL):
    return [
        Element(DOCUMENT, "", "file:///C:/Program%20Files/WindowsApps/Claude/index.html"),
        Element(RADIO_BUTTON, "Claude", aria="checked=false"),
        Element(RADIO_BUTTON, "Code", aria="checked=true"),
        *sidebar,
        Element(DOCUMENT, title, url),
        Element(DOCUMENT, "ActivityWatch", "http://localhost:5600/#/home"),
    ]


SIDEBAR = [
    heading("Pinned"),
    link("Voice messages"),
    heading("WORK | ACME"),
    heading("PRIVATE | APPS | MISC"),
    Element(BUTTON, "PRIVATE | APPS | MISC", role="button"),
    link("Time tracking app Running", current=True),
    link("Trip microsite"),
    heading("Recents"),
]


def test_parse_aria():
    assert parse_aria("readonly=true;current=page") == {"readonly": "true", "current": "page"}
    assert parse_aria("") == {}


def test_strip_title():
    assert strip_title("Time tracking app - Claude Code") == "Time tracking app"
    assert strip_title("Trip plan - Claude") == "Trip plan"
    assert strip_title("Notes - draft") == "Notes - draft"


def test_split_section():
    assert split_section("PRIVATE | APPS | MISC") == ["PRIVATE", "APPS", "MISC"]
    assert split_section("Recents") == ["Recents"]
    assert split_section("") == []


def test_find_section_uses_heading_above_open_conversation():
    assert find_section(SIDEBAR) == "PRIVATE | APPS | MISC"


def test_find_section_is_empty_when_conversation_is_hidden():
    assert find_section([heading("WORK | ACME"), link("Other")]) == ""


def test_tab_name():
    assert tab_name(CODE_URL, "Code") == "Code"
    assert tab_name("https://claude.ai/chat/abc", "Claude") == "Chat"
    assert tab_name("https://claude.ai/unknown/abc", "Claude") == "Claude"


def test_choose_section():
    assert choose_section("WORK | ACME", "WORK | MISC") == "WORK | ACME"
    assert choose_section("", "WORK | ACME") == "WORK | ACME"
    assert choose_section("Pinned", "WORK | ACME") == "WORK | ACME"
    assert choose_section("Pinned", "") == "Pinned"


def test_build_event_data():
    assert build_event_data(window(SIDEBAR)) == {
        "app": "Claude",
        "title": "Time tracking app",
        "tab": "Code",
        "section": "PRIVATE | APPS | MISC",
        "project": "",
        "section_1": "PRIVATE",
        "section_2": "APPS",
        "section_3": "MISC",
        "url": CODE_URL,
    }


def test_build_event_data_uses_remembered_section_for_collapsed_section():
    data = build_event_data(window([heading("WORK | ACME")]), remembered_section="WORK | ACME")
    assert data["section"] == "WORK | ACME"
    assert data["section_2"] == "ACME"


def test_build_event_data_without_conversation():
    assert build_event_data([Element(DOCUMENT, "ActivityWatch", "http://localhost:5600/")]) is None


CHAT_URL = "https://claude.ai/chat/00000002"
CHAT_WINDOW = [
    Element(RADIO_BUTTON, "Claude", aria="checked=true", role="radio"),
    Element(RADIO_BUTTON, "Code", aria="checked=false", role="radio"),
    Element(50021, "Page tools", role="toolbar"),
    link("Meeting notes"),
    Element(TEXT, "/", role="description"),
    Element(TEXT, "Weekly sync", aria="level=2", role="heading"),
    Element(50026, "Sidebar", role="complementary"),
    Element(TEXT, "Navigation", aria="level=2", role="heading"),
    heading("Pinned"),
    Element(BUTTON, "Meeting notes", role="button"),
    Element(BUTTON, "Weekly sync", aria="current=page", role="button"),
    heading("LANGUAGES"),
    Element(BUTTON, "Grammar questions", role="button"),
    Element(50026, "", role="main"),
    Element(TEXT, "Claude responded: summary", aria="level=3", role="heading"),
    Element(BUTTON, "View summary file", aria="current=page", role="button"),
    Element(DOCUMENT, "Weekly sync - Claude", CHAT_URL),
]


def test_find_project_reads_the_link_before_the_chat_title():
    assert find_project(CHAT_WINDOW) == "Meeting notes"
    assert find_project(window(SIDEBAR)) == ""


def test_find_section_accepts_the_buttons_of_the_chat_sidebar():
    assert find_section(CHAT_WINDOW) == "Pinned"


def test_find_section_ignores_marked_buttons_in_the_messages():
    hidden = [e for e in CHAT_WINDOW if e.name != "Weekly sync" or e.role != "button"]
    assert find_section(hidden) == ""


def test_build_event_data_for_chat():
    data = build_event_data(CHAT_WINDOW)
    assert data["tab"] == "Chat"
    assert data["title"] == "Weekly sync"
    assert data["project"] == "Meeting notes"
