# aw-watcher-claude

A watcher for ActivityWatch on Windows. It adds two kinds of data that the
standard watchers do not record:

- **Claude desktop app:** the title of the open conversation, the tab (Chat or
  Code), the sidebar section of the conversation, and the Claude Project of a
  Chat conversation. A section name such as `WORK | ACME` is also stored as
  separate levels (`section_1`, `section_2`), so reports can add up time per level.
- **Chrome:** the profile and the Google account of the active Chrome window.

The watcher reads both through Windows UI Automation, the interface that screen
readers use. All data stays in the local ActivityWatch database.

| Bucket | Data |
| --- | --- |
| `aw-watcher-claude_<hostname>` | `title`, `tab`, `section`, `section_1..n`, `project`, `url` |
| `aw-watcher-chrome-profile_<hostname>` | `profile`, `account`, `folder` |

## Report page

`report/index.html` is a page that aw-server serves at
`http://localhost:5600/pages/time-report/`. The page shows the tracked time per
day or week: Claude conversations by section, Chrome by profile and website,
and other programs.

## Set up

Requirements: Windows, Python 3.11 or later, ActivityWatch with the Python
`aw-server`.

```powershell
.\setup.ps1
```

Then restart ActivityWatch. `setup.ps1` creates the Python environment,
registers the report page in `aw-server.toml`, and creates a shortcut in the
Windows Startup folder that starts the watcher.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest
```
