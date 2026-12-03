"""Read the Claude window through Windows UI Automation."""

from __future__ import annotations

import ctypes
import os
from ctypes import wintypes

import comtypes
import comtypes.client

from .parse import Element

comtypes.client.GetModule("UIAutomationCore.dll")
from comtypes.gen import UIAutomationClient as UIA  # noqa: E402

CLAUDE_EXE = "claude.exe"
CHROME_EXE = "chrome.exe"
# Class name of the profile button in the toolbar of a Chrome window.
CHROME_PROFILE_BUTTON = "AvatarToolbarButton"

# UI Automation property ids.
NAME, CONTROL_TYPE, VALUE, ARIA_ROLE, ARIA_PROPERTIES = 30005, 30003, 30045, 30101, 30102
CLASS_NAME, FULL_DESCRIPTION = 30012, 30159
TREE_SCOPE_DESCENDANTS = 4
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

_user32 = ctypes.WinDLL("user32", use_last_error=True)
_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
_user32.GetForegroundWindow.restype = wintypes.HWND
_kernel32.OpenProcess.restype = wintypes.HANDLE
_kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
_kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE,
    wintypes.DWORD,
    wintypes.LPWSTR,
    ctypes.POINTER(wintypes.DWORD),
]
_kernel32.CloseHandle.argtypes = [wintypes.HANDLE]


def _process_name(hwnd: int) -> str:
    """Return the file name of the program that owns a window, in lower case."""
    pid = wintypes.DWORD()
    _user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(pid))
    handle = _kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    if not handle:
        return ""
    try:
        size = wintypes.DWORD(1024)
        buffer = ctypes.create_unicode_buffer(size.value)
        if not _kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            return ""
        return os.path.basename(buffer.value).lower()
    finally:
        _kernel32.CloseHandle(handle)


def active_window() -> tuple[int, str]:
    """Return the handle of the active window and the file name of its program."""
    hwnd = _user32.GetForegroundWindow()
    if not hwnd:
        return 0, ""
    return hwnd, _process_name(hwnd)


class WindowReader:
    """Reads all elements of a window in one request to the Claude app."""

    def __init__(self) -> None:
        self._automation = comtypes.client.CreateObject(UIA.CUIAutomation, interface=UIA.IUIAutomation)
        self._cache = self._automation.CreateCacheRequest()
        for prop in (NAME, CONTROL_TYPE, VALUE, ARIA_ROLE, ARIA_PROPERTIES):
            self._cache.AddProperty(prop)
        self._everything = self._automation.CreateTrueCondition()
        self._profile_cache = self._automation.CreateCacheRequest()
        for prop in (NAME, FULL_DESCRIPTION):
            self._profile_cache.AddProperty(prop)
        self._is_profile_button = self._automation.CreatePropertyCondition(CLASS_NAME, CHROME_PROFILE_BUTTON)

    def read_chrome_profile_button(self, hwnd: int) -> tuple[str, str] | None:
        """Return the name and the description of the profile button of a Chrome window."""
        window = self._automation.ElementFromHandle(hwnd)
        button = window.FindFirstBuildCache(
            TREE_SCOPE_DESCENDANTS, self._is_profile_button, self._profile_cache
        )
        if not button:
            return None
        return button.CachedName or "", button.GetCachedPropertyValue(FULL_DESCRIPTION) or ""

    def read(self, hwnd: int) -> list[Element]:
        window = self._automation.ElementFromHandle(hwnd)
        found = window.FindAllBuildCache(TREE_SCOPE_DESCENDANTS, self._everything, self._cache)
        elements = []
        for index in range(found.Length):
            item = found.GetElement(index)
            elements.append(
                Element(
                    control_type=item.CachedControlType,
                    name=item.CachedName or "",
                    value=item.GetCachedPropertyValue(VALUE) or "",
                    aria=item.GetCachedPropertyValue(ARIA_PROPERTIES) or "",
                    role=item.GetCachedPropertyValue(ARIA_ROLE) or "",
                )
            )
        return elements
