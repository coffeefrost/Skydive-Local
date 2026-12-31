#!/usr/bin/env python3
"""Fetch the pinned Vosk inputs used by the Intel Mac prototype."""
import argparse
import hashlib
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1] / "mac" / "voice"
WHEEL = ("https://files.pythonhosted.org/packages/44/19/5e8299237bc2005c3d155d3b48adba6fd6484465ad5c970302fc1d37947d/vosk-0.3.44-py3-none-macosx_10_6_universal2.whl",
         "029d0b3d6a5cff874c575b8a5814a4cccfb37608cff52e846c02a8c67a882801")
MODEL = ("https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",
         "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498")
PREFIX = "vosk-model-small-en-us-0.15/"

def acquire(spec, existing, dest):
    url, expected = spec
    if existing:
        shutil.copyfile(existing, dest)
    else:
        subprocess.run(["curl", "-fL", "--proto", "=https", "--retry", "2", "-o", str(dest), url], check=True)
    with dest.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != expected:
        raise SystemExit("Checksum mismatch for " + dest.name + "; refusing extraction")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wheel", type=Path, help="Use a pre-downloaded exact wheel")
    parser.add_argument("--model", type=Path, help="Use a pre-downloaded exact model archive")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="skydive-voice-") as temp:
        t=Path(temp)
        acquire(WHEEL,args.wheel,t/"vosk.whl")
        acquire(MODEL,args.model,t/"model.zip")
        with zipfile.ZipFile(t/"vosk.whl") as wheel:
            (t/"libvosk.dylib").write_bytes(wheel.read("vosk/libvosk.dyld"))
        model=t/"model"
        model.mkdir()
        with zipfile.ZipFile(t/"model.zip") as archive:
            for info in archive.infolist():
                if info.is_dir():
                    continue
                if not info.filename.startswith(PREFIX):
                    raise SystemExit("Unexpected model archive member")
                relative=Path(info.filename[len(PREFIX):])
                if relative.is_absolute() or ".." in relative.parts or stat.S_ISLNK(info.external_attr >> 16):
                    raise SystemExit("Unsafe model archive member")
                target=model/relative
                target.parent.mkdir(parents=True,exist_ok=True)
                with archive.open(info) as inp,target.open("wb") as out:
                    shutil.copyfileobj(inp,out)
        if not (model/"am/final.mdl").is_file():
            raise SystemExit("Model is incomplete.")
        if (ROOT/"model").exists() or (ROOT/"libvosk.dylib").exists():
            raise SystemExit("Existing voice assets preserved. Move them aside before refreshing.")
        shutil.copytree(model,ROOT/"model")
        shutil.copyfile(t/"libvosk.dylib",ROOT/"libvosk.dylib")
    print("Vosk voice inputs verified and ready.")

if __name__=="__main__":
    main()
