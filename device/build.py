"""Stage the official Z21 project and compile the shared six-page application on Windows."""
from pathlib import Path
import array
import json
import math
import shutil
import subprocess
import wave
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / ".tools"
IDE = TOOLS / "FlyThings"
TARGET = ROOT / "device" / "SixPages"
SDK = ROOT / "vendor/Ulanzi-U-Clock-TC002/Z21_TC002_Demo"
QJS = ROOT / "vendor/quickjs-2024-01-13"
BIN = IDE / "sdk/toolchains/z21/bin"
BUILD = TOOLS / "six-build"


def run(*args, cwd=ROOT):
    subprocess.run([str(a) for a in args], cwd=cwd, check=True)


def prepare():
    BUILD.mkdir(parents=True, exist_ok=True)
    for name in ["src", "ui", ".settings"]:
        shutil.copytree(SDK / name, TARGET / name, dirs_exist_ok=True)
    for name in [".cproject", ".deps.lock", "Manifest.xml"]:
        shutil.copy2(SDK / name, TARGET / name)
    project = (SDK / ".project").read_text(encoding="utf8").replace("Z21_TC002_Demo", "SixPages")
    (TARGET / ".project").write_text(project, encoding="utf8")
    src = TARGET / "src"
    shutil.copy2(ROOT / "device/mainLogic.cc", src / "logic/mainLogic.cc")
    shutil.copy2(QJS / "quickjs.h", src / "quickjs.h")
    tomato = ET.parse(ROOT / "tomato-10x11.svg").getroot()
    pixels = [[int(p.attrib["x"]), int(p.attrib["y"]), p.attrib["fill"]] for p in tomato]
    parts = ["const tomatoPixels = " + json.dumps(pixels) + ";"]
    for name in ["core.js", "device/runtime.js", "display.js"]:
        parts.append((ROOT / name).read_text(encoding="utf8"))
    script = "\n".join(parts)
    (src / "device_bundle.h").write_text('static const char deviceBundle[] = R"TC002(' + script + ')TC002";\n', encoding="utf8")
    (BUILD / "device.js").write_text(script, encoding="utf8")


def compile_engine():
    objects = []
    for name in ["quickjs", "libregexp", "libunicode", "cutils", "libbf"]:
        obj = BUILD / (name + ".o")
        if not obj.exists() or obj.stat().st_mtime < (QJS / (name + ".c")).stat().st_mtime:
            run(BIN / "arm-pc-linux-gnueabihf-gcc.exe", "-std=gnu11", "-Os", "-fPIC",
                "-D_GNU_SOURCE", '-DCONFIG_VERSION="2024-01-13"', "-DCONFIG_BIGNUM",
                "-c", QJS / (name + ".c"), "-o", obj)
        objects.append(obj)
    run(BIN / "arm-pc-linux-gnueabihf-ar.exe", "rcs", TARGET / "src/dependencies/lib/libquickjs.a", *objects)
    shutil.copy2(BIN.parent / "arm-pc-linux-gnueabihf/lib/libatomic.a", TARGET / "src/dependencies/lib")


def audio_assets():
    resources = TARGET / "resources"
    resources.mkdir(exist_ok=True)
    notes = [523, 659, 784, 880, 988, 1047]
    for name, sequence in [("focus", notes), ("break", notes[::-1]), ("countdown", [780]*3), ("preview", [540])]:
        spacing, length = (0.48, 0.36) if len(sequence)==6 else (0.22, 0.16)
        rate = 22050
        samples = array.array("h", [0]) * int(rate*((len(sequence)-1)*spacing+length+0.01))
        for n, frequency in enumerate(sequence):
            first = int(n*spacing*rate)
            for i in range(int(length*rate)):
                t = i/rate
                envelope = min(1, t/0.01, (length-t)/0.02)
                samples[first+i] = round(8500*envelope*math.sin(2*math.pi*frequency*t))
        wav = BUILD / (name + ".wav")
        with wave.open(str(wav), "wb") as out:
            out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
            out.writeframes(samples.tobytes())
        run("ffmpeg", "-loglevel", "error", "-y", "-i", wav, "-c:a", "libmp3lame", "-b:a", "64k", resources / (name+".mp3"))


def stage_debug():
    """Stage resources for the IDE's Wi-Fi ADB /tmp target."""
    dest = ROOT / "device" / "wifi-debug"
    for folder in ["ui", "lib", "tr", "font"]:
        (dest / folder).mkdir(parents=True, exist_ok=True)
    prefs = (TARGET / ".settings/com.zksw.flythings.easyui.prefs").read_text(encoding="utf8")
    line = next(line for line in prefs.splitlines() if line.startswith("easyui.cfg.debug="))
    config = json.loads(line.partition("=")[2].replace(r"\:", ":"))
    config.update(zkdebug=True, touchDev="/dev/input/event0",
                  resPath="/tmp/ui/", languagePath="/tmp/tr/", startupLibPath="/tmp/lib/libzkgui.so")
    (dest / "EasyUI.cfg").write_text(json.dumps(config, indent=2), encoding="utf8")
    for asset in [*(TARGET / "ui").glob("*.ftu"), *(TARGET / "resources").glob("*.mp3")]:
        shutil.copy2(asset, dest / "ui")
    shutil.copy2(TARGET / "Release/libzkgui.so", dest / "lib")
    # The Z21 audio manifest marks these optional shared objects as non-system libraries.
    packages = IDE / "bin/.dep/public/z21"
    for name in ["aec", "apc"]:
        for library in (packages / name / "0.0.0/lib").glob("*.so"):
            shutil.copy2(library, dest / "lib")
    return dest


if __name__ == "__main__":
    prepare()
    compile_engine()
    audio_assets()
    run(IDE / "bin/eclipsec.exe", "--launcher.suppressErrors", "-nosplash", "-data", TOOLS / "six-workspace",
        "-application", "org.eclipse.cdt.managedbuilder.core.headlessbuild", "-import", TARGET.as_uri(),
        "-build", "SixPages/Release", "-consoleLog")
    print(stage_debug())
