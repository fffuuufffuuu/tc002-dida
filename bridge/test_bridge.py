import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import call, patch
import run
import hook


class ClockSyncTests(unittest.TestCase):
    def test_boot_clock_is_set_from_windows_in_utc(self):
        with patch.object(run.time, "time", return_value=1796823420.5), \
                patch.object(run, "adb", side_effect=["54180", "1796823420"]) as adb:
            self.assertTrue(run.sync_device_clock())
        self.assertEqual(adb.call_args_list, [
            call("shell", "date -u +%s", timeout=3),
            call("shell", "date -u -s @1796823420 >/dev/null && date -u +%s", timeout=3),
        ])

    def test_clock_within_tolerance_is_left_alone(self):
        with patch.object(run.time, "time", return_value=1796823420.5), \
                patch.object(run, "adb", return_value="1796823419") as adb:
            self.assertTrue(run.sync_device_clock())
        adb.assert_called_once_with("shell", "date -u +%s", timeout=3)

    def test_failed_clock_update_is_reported_for_retry(self):
        with patch.object(run.time, "time", return_value=1796823420.5), \
                patch.object(run, "adb", side_effect=["54180", "54181"]):
            self.assertFalse(run.sync_device_clock())

    def test_invalid_clock_read_is_reported_without_setting_date(self):
        with patch.object(run, "adb", return_value="date: unavailable") as adb:
            self.assertFalse(run.sync_device_clock())
        adb.assert_called_once_with("shell", "date -u +%s", timeout=3)


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(":memory:")
        self.db.execute("CREATE TABLE sessions(id PRIMARY KEY,state,touched,pending)")
        self.db.execute("CREATE TABLE focus(id PRIMARY KEY,remote)")
        self.key=str(int((time.time()-1800)*1000))+"-1"

    def event(self,sid,event,**metadata):
        with self.db:
            hook.observe(self.db,dict(session_id=sid,hook_event_name=event,**metadata))

    def test_concurrent_wait_and_return_to_green_on_stop(self):
        self.event("a","SessionStart",source="startup")
        self.assertEqual(hook.lamp(self.db,time.time()),("green", False))
        self.event("a","UserPromptSubmit")
        self.event("b","PermissionRequest",tool_use_id="request-1")
        self.event("b","PostToolUse",tool_use_id="different")
        self.assertEqual(hook.lamp(self.db,time.time()),("yellow", False))
        self.event("b","PostToolUse",tool_use_id="request-1")
        self.assertEqual(hook.lamp(self.db,time.time()),("red", False))
        self.event("a","Stop")
        self.assertEqual(hook.lamp(self.db,time.time()),("red", False))
        self.event("b","SessionEnd")
        self.assertEqual(hook.lamp(self.db,time.time()),("green", False))

    def test_permission_without_call_id_clears_only_on_matching_tool_output(self):
        action = {"tool_name": "Bash", "turn_id": "turn", "tool_input": {"command": "Get-Location"}}
        self.event("a","PermissionRequest",**{**action,"tool_input":{**action["tool_input"],"description":"Local check"}})
        self.assertEqual(hook.lamp(self.db,time.time()),("yellow", False))
        self.assertNotIn("Get-Location", self.db.execute("SELECT pending FROM sessions").fetchone()[0])
        self.event("a","PostToolUse",**{**action,"turn_id":"other"},tool_use_id="different-turn")
        self.event("a","PostToolUse",**{**action,"tool_input":{"command":"hostname"}},tool_use_id="parallel")
        self.assertEqual(hook.lamp(self.db,time.time()),("yellow", False))
        self.event("a","PostToolUse",**action,tool_use_id="approved-call")
        self.assertEqual(hook.lamp(self.db,time.time()),("red", False))

    def test_old_permission_wait_stored_by_tool_name_can_clear(self):
        self.event("a","PermissionRequest",tool_name="Bash")
        self.event("a","PostToolUse",tool_name="Bash",turn_id="turn",tool_use_id="completed-call")
        self.assertEqual(hook.lamp(self.db,time.time()),("red", False))

    def test_permission_request_does_not_replace_an_explicit_async_question(self):
        self.event("a","PreToolUse",tool_name="functions.request_user_input_async",tool_use_id="question-1")
        self.event("a","PermissionRequest",tool_name="Bash",tool_use_id="approval-1")
        self.event("a","PostToolUse",tool_name="Bash",tool_use_id="approval-1")
        self.event("a","Stop")
        self.assertEqual(hook.lamp(self.db,time.time()),("yellow", False))

    def test_stop_keeps_an_explicit_async_question_waiting(self):
        self.event("a", "UserPromptSubmit")
        self.event("a", "PreToolUse", tool_name="functions.request_user_input_async", tool_use_id="question-1")
        self.event("a", "PostToolUse", tool_name="functions.request_user_input_async", tool_use_id="question-1")
        self.event("a", "Stop")
        self.assertEqual(hook.lamp(self.db,time.time()), ("yellow", False))

        self.event("a", "UserPromptSubmit")
        self.assertEqual(hook.lamp(self.db,time.time()), ("red", False))
        self.event("a", "Stop")
        self.assertEqual(hook.lamp(self.db,time.time()), ("green", False))

    def test_old_running_record_does_not_mask_a_confirmed_idle_session(self):
        with patch.object(hook.time, "time", return_value=1000):
            self.event("old", "UserPromptSubmit")
        self.assertEqual(hook.lamp(self.db,1000+hook.ACTIVE_TIMEOUT), ("off", False))

        new_time = 1000 + hook.ACTIVE_TIMEOUT + 1
        with patch.object(hook.time, "time", return_value=new_time):
            self.event("new", "Stop")
        self.assertEqual(hook.lamp(self.db,new_time), ("green", False))
        self.assertEqual(hook.lamp(self.db,new_time+hook.ACTIVE_TIMEOUT), ("green", True))
        self.event("new", "SessionEnd")
        self.assertEqual(hook.lamp(self.db,new_time+hook.ACTIVE_TIMEOUT), ("off", False))

    def test_green_dims_after_15_minutes_and_a_new_completion_restores_brightness(self):
        with patch.object(hook.time, "time", return_value=1000):
            self.event("a", "Stop")
        self.assertEqual(hook.lamp(self.db,1899.999), ("green", False))
        self.assertEqual(hook.lamp(self.db,1900), ("green", True))

        with patch.object(hook.time, "time", return_value=2000):
            self.event("b", "UserPromptSubmit")
            self.assertEqual(hook.lamp(self.db,2000), ("red", False))
            self.event("b", "Stop")
        self.assertEqual(hook.lamp(self.db,2000), ("green", False))
        self.assertEqual(hook.lamp(self.db,2900), ("green", True))

    def test_hook_activity_survives_session_removal(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(hook, "database", return_value=self.db), \
                patch.object(hook, "ACTIVITY", Path(folder) / "last-hook"):
            hook.record_hook({"hook_event_name": "Stop"})
            self.assertIsNone(hook.last_hook_time())

            self.event("a", "SessionStart", source="startup")
            hook.record_hook({"session_id": "a", "hook_event_name": "SessionEnd"})
            self.assertIsNotNone(hook.last_hook_time())
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0], 0)

    def test_focus_success_and_duplicate(self):
        with patch.object(run,"dida",side_effect=[[],{"id":"remote"}]) as dida:
            twice=[run.reconcile(self.db,{"id":self.key}) for _ in range(2)]
            self.assertEqual(twice,[self.key,self.key])
            self.assertEqual(dida.call_count,2)
            self.assertIn("1500",dida.call_args.args)

    def test_focus_creation_uses_actual_duration_and_end_time(self):
        record = {"id": "1796515200500-1", "duration": 1687}
        with patch.object(run.time,"time",return_value=1796517200), \
                patch.object(run,"dida",side_effect=[[],{"id":"remote"}]) as dida:
            self.assertEqual(run.reconcile(self.db,record),record["id"])
        self.assertEqual(dida.call_args.args, (
            "create", "--type", "pomodoro", "--start-time", "2026-12-06T00:00:00+0000",
            "--end-time", "2026-12-06T00:28:07+0000", "--duration", "1687",
            "--note", "TC002 1796515200500-1",
        ))

    def test_lost_reply_reconciles_without_duplicate_write(self):
        record = {"id": self.key, "duration": 1620}
        with patch.object(run,"dida",side_effect=[[],RuntimeError("lost response")]):
            with self.assertRaises(RuntimeError):
                run.reconcile(self.db,record)
        with patch.object(run,"dida",side_effect=[[],[{"id":"remote","note":"TC002 "+self.key}]]) as dida:
            self.assertIsNone(run.reconcile(self.db,record))
            self.assertEqual(run.reconcile(self.db,record),self.key)
            self.assertTrue(all(c.args[0]=="list" for c in dida.call_args_list))


if __name__=="__main__":
    unittest.main()
