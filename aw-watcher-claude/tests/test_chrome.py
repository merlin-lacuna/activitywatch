import json

from aw_watcher_claude.chrome import Profile, build_profile_data, match_profile, parse_local_state

PROFILES = [
    Profile("Default", "M", "m@example.com", "M Smith"),
    Profile("Profile 1", "example.com", "alex@example.com", "Alex Carter"),
    Profile("Profile 3", "Sam", "sam@example.com", "Sam Lee"),
    Profile("Profile 4", "acme.example", "alex@acme.example", "Alex Carter"),
    Profile("Profile 6", "acme.example", "team@acme.example", "Team Account"),
]


def test_parse_local_state():
    text = json.dumps(
        {"profile": {"info_cache": {"Profile 4": {"name": "acme.example", "user_name": "a@b.c", "gaia_name": "A B"}}}}
    )
    assert parse_local_state(text) == [Profile("Profile 4", "acme.example", "a@b.c", "A B")]
    assert parse_local_state("{}") == []


def test_match_by_button_name():
    assert match_profile("Sam", "", PROFILES).folder == "Profile 3"
    assert match_profile("M", "", PROFILES).folder == "Default"


def test_match_by_description_of_company_profile():
    assert match_profile("Work", "Alex (example.com)", PROFILES).folder == "Profile 1"


def test_match_uses_first_name_when_two_profiles_share_a_name():
    assert match_profile("Work", "Alex (acme.example)", PROFILES).folder == "Profile 4"
    assert match_profile("Work", "Team (acme.example)", PROFILES).folder == "Profile 6"


def test_unknown_button_text_is_recorded_as_is():
    assert match_profile("Incognito", "", PROFILES) is None
    assert build_profile_data("Incognito", "", PROFILES) == {
        "app": "Chrome",
        "profile": "Incognito",
        "account": "",
        "folder": "",
    }


def test_build_profile_data():
    assert build_profile_data("Work", "Alex (acme.example)", PROFILES) == {
        "app": "Chrome",
        "profile": "acme.example",
        "account": "alex@acme.example",
        "folder": "Profile 4",
    }
