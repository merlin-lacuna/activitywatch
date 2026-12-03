# Sets up the watcher on this PC. Run this script from a normal PowerShell window.
#  1. Creates the Python environment in .venv and installs the watcher.
#  2. Registers the report page in the configuration of aw-server.
#  3. Creates a shortcut in the Windows Startup folder that starts the watcher.
# Restart ActivityWatch after the first run, so that aw-server reads its configuration again.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding $false

if (-not (Test-Path "$root\.venv\Scripts\pythonw.exe")) { python -m venv "$root\.venv" }
& "$root\.venv\Scripts\python.exe" -m pip install --quiet --disable-pip-version-check -e "$root[dev]"

$toml = Join-Path $env:LOCALAPPDATA 'activitywatch\activitywatch\aw-server\aw-server.toml'
$report = (Join-Path $root 'report').Replace('\', '/')
$text = [IO.File]::ReadAllText($toml)
$text = [regex]::Replace($text, '(?m)^time-report\s*=.*\r?\n?', '')
$text = [regex]::Replace($text, '(?m)^\[server\.custom_static\][ \t]*\r?\n?', "[server.custom_static]`ntime-report = `"$report`"`n")
[IO.File]::WriteAllText($toml, $text, $utf8)

$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'aw-watcher-claude.lnk'))
$shortcut.TargetPath = "$root\.venv\Scripts\pythonw.exe"
$shortcut.Arguments = '-m aw_watcher_claude.main'
$shortcut.WorkingDirectory = $root
$shortcut.Description = 'ActivityWatch watcher for Claude conversations and Chrome profiles'
$shortcut.Save()

"report folder: $report"
"shortcut target: $($shortcut.TargetPath)"
"setup finished"
