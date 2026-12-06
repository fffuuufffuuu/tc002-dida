"""Codex hook: store lifecycle metadata only. Never persist prompts or tool arguments."""
import hashlib
import json
import sqlite3
import sys
import time
from pathlib import Path

STATE = Path(__file__).resolve().parents[1] / ".tools" / "bridge-state"
ACTIVITY = STATE / "last-hook"
EVENTS = ["SessionStart", "SessionEnd", "UserPromptSubmit", "PermissionRequest", "PreToolUse", "PostToolUse", "Stop", "Interrupt"]
ACTIVE_TIMEOUT = 15 * 60
GREEN_DIM_DELAY = 15 * 60
WAITING_FOR_ASYNC_REPLY = "async-user-reply"


def database():
    STATE.mkdir(exist_ok=True)
    db = sqlite3.connect(STATE / "events.db", timeout=1)
    db.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, state TEXT, touched REAL, pending TEXT)")
    return db


def approval_key(data):
    tool = data.get("tool_name") or ""
    turn = data.get("turn_id")
    if not tool or not turn:
        return tool
    arguments = data.get("tool_input")
    if tool in ("Bash", "apply_patch") and isinstance(arguments, dict):
        arguments = arguments.get("command")
    # PermissionRequest normally has no tool-use ID. Persist only a digest of the matching fields.
    encoded = json.dumps([turn, tool, arguments], sort_keys=True, separators=(",", ":"))
    return "approval:" + hashlib.sha256(encoded.encode()).hexdigest()


def observe(db, data):
    sid = data.get("session_id")
    event = data.get("hook_event_name")
    if not sid or event not in EVENTS:
        return False
    key = hashlib.sha256(sid.encode()).hexdigest()
    tool = data.get("tool_name") or ""
    call_id = data.get("tool_use_id")
    db.execute("BEGIN IMMEDIATE")
    row = db.execute("SELECT state,pending FROM sessions WHERE id=?", (key,)).fetchone()
    state, pending = row or ("unknown", "")
    if event == "SessionEnd":
        db.execute("DELETE FROM sessions WHERE id=?", (key,))
        return True
    if event == "UserPromptSubmit":
        state, pending = "running", ""
    elif event == "PermissionRequest":
        if pending != WAITING_FOR_ASYNC_REPLY:
            state, pending = "waiting", call_id or approval_key(data)
    elif event == "PreToolUse" and tool.endswith(("request_user_input", "request_user_input_async")):
        state = "waiting"
        pending = WAITING_FOR_ASYNC_REPLY if tool.endswith("request_user_input_async") else (call_id or tool)
    elif event in ("PreToolUse", "PostToolUse"):
        resolved = (event == "PostToolUse" and pending and pending != WAITING_FOR_ASYNC_REPLY
                    and (pending in (call_id, tool) or pending == approval_key(data)))
        if state != "waiting" or resolved:
            state, pending = "running", ""
    elif event == "Interrupt" or (event == "SessionStart" and data.get("source") == "startup"):
        state, pending = "ready", ""
    elif event == "Stop" and pending != WAITING_FOR_ASYNC_REPLY:
        state, pending = "ready", ""
    db.execute("INSERT OR REPLACE INTO sessions VALUES(?,?,?,?)",(key,state,time.time(),pending))
    return True


def lamp(db, now):
    # A confirmed idle session stays idle until its next lifecycle event.
    latest = {
        state: touched
        for state, touched in db.execute("SELECT state,MAX(touched) FROM sessions GROUP BY state")
        if state == "ready" or now - touched < ACTIVE_TIMEOUT
    }
    if "waiting" in latest: return "yellow", False
    if "running" in latest: return "red", False
    if latest.keys() == {"ready"}: return "green", now - latest["ready"] >= GREEN_DIM_DELAY
    return "off", False


def last_hook_time():
    try:
        return ACTIVITY.stat().st_mtime
    except OSError:
        return None


def record_hook(data):
    with database() as db:
        observed = observe(db, data)
    if observed:
        ACTIVITY.touch()


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin.buffer)
        record_hook(payload)
    except (ValueError, OSError, sqlite3.Error):
        pass
    print("{}")
