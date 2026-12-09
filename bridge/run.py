"""Windows bridge for both TC002 installation modes."""
import concurrent.futures
import datetime
import json
import math
import msvcrt
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

from hook import STATE, database, lamp, last_hook_time
from gallery import GalleryUpload, serve

ROOT = Path(__file__).resolve().parents[1]
ADB = ROOT / ".tools/FlyThings/sdk/platform-tools/adb/adb.exe"
DIDA = ROOT / ".tools/dida/node_modules/@suibiji/dida-cli/dist/index.js"
WEATHER = "https://api.open-meteo.com/v1/forecast?latitude=31.23&longitude=121.47&current=temperature_2m,weather_code&timeformat=unixtime"
CLOCK_TOLERANCE_SECONDS = 3
CLOCK_CHECK_INTERVAL_SECONDS = 60
CLOCK_RETRY_INTERVAL_SECONDS = 10


def adb_target():
    target = os.environ.get("TC002_ADB_TARGET", "").strip()
    if target:
        return target
    try:
        return (STATE / "target.txt").read_text(encoding="utf-8-sig").strip()
    except FileNotFoundError:
        return ""


TARGET = adb_target()


def command(args, timeout=10):
    proc = subprocess.run(args, capture_output=True, timeout=timeout, creationflags=subprocess.CREATE_NO_WINDOW)
    if proc.returncode:
        raise RuntimeError("command failed")
    return proc.stdout.decode("utf-8", errors="replace").strip()


def adb(*args, timeout=10):
    return command([ADB, "-s", TARGET, *args], timeout)


def sync_device_clock():
    try:
        device_time = int(adb("shell", "date -u +%s", timeout=3))
        host_time = time.time()
        if abs(host_time - device_time) <= CLOCK_TOLERANCE_SECONDS:
            return True
        # The device clock stores UTC. Its display applies the UTC+8 offset.
        updated_time = int(adb("shell", f"date -u -s @{int(host_time)} >/dev/null && date -u +%s", timeout=3))
        return abs(time.time() - updated_time) <= CLOCK_TOLERANCE_SECONDS
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError):
        return False


def save(name, data):
    path = STATE / name
    temp = path.with_suffix(".new")
    temp.write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")
    os.replace(temp, path)


def fetch_weather():
    result = json.loads(command(["curl.exe","-fsSL","--max-time","12",WEATHER],15))["current"]
    temp, code, observed = result["temperature_2m"], result["weather_code"], result["time"]
    if not math.isfinite(temp) or not -90 <= temp <= 65 or not 0 <= code <= 99:
        raise ValueError("Invalid weather sample")
    return {"temp":temp,"code":code,"observed":observed}


def iso(epoch):
    return datetime.datetime.fromtimestamp(epoch,datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+0000")


def dida(*args):
    node_path = STATE / "node.txt"
    node = node_path.read_text(encoding="utf8").strip() if node_path.is_file() else shutil.which("node")
    return json.loads(command([node or "node", DIDA, "focus", *args, "--json"],25))


def reconcile(db, record):
    key = record["id"]
    match = re.fullmatch(r"(\d{13})-\d+",key)
    if not match:
        return None
    # Device IDs embed wall-clock start. Older queue entries represent exactly 25 minutes.
    duration = record.get("duration", 1500)
    if type(duration) is not int or duration < 1500:
        return None
    start = int(match[1])//1000
    end = start+duration
    if start < 1735689600 or end > time.time()+60:
        return None
    row = db.execute("SELECT remote FROM focus WHERE id=?", (key,)).fetchone()
    if row and row[0]:
        return key
    note = "TC002 "+key
    listed = dida("list","--type","pomodoro","--from",iso(start-60),"--to",iso(end+60))
    if not isinstance(listed,list):
        raise ValueError("Invalid focus list")
    remote = next((item.get("id") for item in listed if item.get("note")==note),None)
    if not remote and row:
        return None  # A POST may already have succeeded. Reconcile on later reads.
    if not remote:
        db.execute("INSERT INTO focus VALUES(?,NULL)",(key,))
        db.commit()
        created = dida("create","--type","pomodoro","--start-time",iso(start),"--end-time",iso(end),
                       "--duration",str(duration),"--note",note)
        remote = created.get("id") if isinstance(created,dict) else None
    if not remote:
        return None
    db.execute("INSERT OR REPLACE INTO focus VALUES(?,?)",(key,str(remote)))
    db.commit()
    return key


def sync_focus():
    rows = json.loads(adb("shell","cat","/tmp/tc002-focus.json"))
    if not isinstance(rows,list):
        raise ValueError("Invalid outbox")
    pending = [row for row in rows if row.get("synced") is False]
    acks = []
    with database() as db:
        db.execute("CREATE TABLE IF NOT EXISTS focus (id TEXT PRIMARY KEY, remote TEXT)")
        for row in pending[:64]:
            accepted = reconcile(db,row)
            if accepted:
                acks.append(accepted)
    return len(pending),acks


def run():
    STATE.mkdir(exist_ok=True)
    lock=(STATE/"worker.lock").open("a+b")
    try:
        msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
    except OSError:
        return
    gallery = GalleryUpload()
    try:
        serve(ROOT, gallery)
    except OSError as error:
        print(f"TC002 gallery control unavailable: {error}", file=sys.stderr)
        gallery = None
    try:
        weather=json.loads((STATE/"weather.json").read_text(encoding="utf8"))
    except (OSError,ValueError):
        weather=None
    acks=[]; pending=None
    weather_task=focus_task=None
    next_weather=next_focus=0
    next_clock_check = 0
    pool=concurrent.futures.ThreadPoolExecutor(max_workers=2)
    with database() as db:
        while True:
            now=time.time()
            if weather_task and weather_task.done():
                try:
                    weather=weather_task.result()
                    save("weather.json",weather)
                    next_weather=now+900
                except (OSError,ValueError,RuntimeError,KeyError,subprocess.SubprocessError):
                    next_weather=now+60
                weather_task=None
            if focus_task and focus_task.done():
                try:
                    pending,acks=focus_task.result()
                except (OSError,ValueError,KeyError,RuntimeError,subprocess.SubprocessError):
                    pending=None
                focus_task=None; next_focus=now+20
            if not weather_task and now>=next_weather:
                weather_task=pool.submit(fetch_weather)
            light, dim=lamp(db,now)
            sent=False
            try:
                command([ADB,"connect",TARGET],7)
                if adb("get-state")!="device": raise RuntimeError("offline")
                if time.monotonic() >= next_clock_check:
                    clock_ok = sync_device_clock()
                    next_clock_check = time.monotonic() + (
                        CLOCK_CHECK_INTERVAL_SECONDS if clock_ok else CLOCK_RETRY_INTERVAL_SECONDS
                    )
                if not focus_task and now>=next_focus:
                    focus_task=pool.submit(sync_focus)
                hook_time = last_hook_time()
                packet={"time":time.time(),"weather":weather,"lamp":light,"lampDim":dim,"acks":acks,"hookTime":hook_time}
                if gallery:
                    packet["gallery"] = gallery.snapshot()["pending"]
                save("send.json",packet)
                adb("push",STATE/"send.json","/tmp/tc002-bridge.next")
                if adb("shell","mv /tmp/tc002-bridge.next /tmp/tc002-bridge.json && echo OK")!="OK":
                    raise RuntimeError("Snapshot not installed")
                sent=True
            except (OSError,RuntimeError,subprocess.SubprocessError):
                next_clock_check = 0
            if gallery:
                reported = None
                if sent:
                    try:
                        reported = json.loads(adb("shell", "cat", "/tmp/tc002-gallery.json"))
                    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
                        pass
                gallery.observe(reported, time.time())
            save("status.json",{"time":now,"delivered":sent,"lamp":light,"lampDim":dim,"weather":weather,
                                "focusPending":pending,"acknowledged":len(acks)})
            time.sleep(4)


if __name__=="__main__":
    if not TARGET:
        sys.exit("Set TC002_ADB_TARGET or write the device address (IP:port) to .tools/bridge-state/target.txt.")
    run()
