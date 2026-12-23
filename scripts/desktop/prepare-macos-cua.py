"""Prepare the pinned signed macOS runtime and notices for the Nexus app."""
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import tarfile

root = pathlib.Path(__file__).resolve().parents[2]
pin = (root / "internal/service/computeruse/pin.go").read_text()
version = re.search(r'const pinnedCUAVersion = "([^"]+)"', pin)[1]
arch = sys.argv[1]
name = f"nexuscua-{version}-macos-{arch}"
archive = name + ".tar.gz"
digest = re.search(r'"' + re.escape(archive) + r'":\s*"([0-9a-f]{64})"', pin)[1]
cache = root / "desktop/macos/.build/cua-cache"
cache.mkdir(parents=True, exist_ok=True)
url = f"https://github.com/nexus-research-lab/nexus-cua/releases/download/v{version}/"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fetch(file, directory):
    path = cache / file
    if not path.is_file():
        temp = directory / file
        subprocess.run(["curl", "--proto", "=https", "-fsSL", "--retry", "2",
                        "--max-time", "120", url + file, "-o", temp], check=True)
        temp.replace(path)
    return path


with tempfile.TemporaryDirectory(dir=cache) as folder:
    work = pathlib.Path(folder)
    package = fetch(archive, work)
    checksum = fetch(archive + ".sha256", work)
    if sha(package) != digest or checksum.read_text().split()[0] != digest:
        raise SystemExit(f"CUA archive mismatch, check {package} and {checksum}")
    with tarfile.open(package) as source:
        members = source.getmembers()
        paths = {entry.name for entry in members}
        if (len(members) > 2048 or len(paths) != len(members)
                or any(not (entry.isdir() or entry.isfile())
                       or pathlib.PurePosixPath(entry.name).parts[:1] != (name,)
                       or ".." in pathlib.PurePosixPath(entry.name).parts for entry in members)):
            raise SystemExit("Invalid CUA archive layout")
        source.extractall(work, members=members)
    manifest = json.loads((work / name / "manifest.json").read_text())
    binary = work / name / "nexuscua"
    if (manifest["contract"] != "nexus.cua.release.v1" or manifest["version"] != version or manifest["architecture"] != arch
            or manifest["platform"] != "macos" or manifest["release_state"] != "published"
            or sha(binary) != manifest["files"]["runtime"]["sha256"]):
        raise SystemExit("CUA runtime manifest mismatch")
    signed = [binary]
    # Releases from 0.3.0 also ship the pointer and annotation helper.
    helper = manifest["files"].get("stage")
    if helper:
        stage = work / name / "nexuscua-stage"
        if helper["path"] != stage.name or sha(stage) != helper["sha256"]:
            raise SystemExit("CUA stage helper manifest mismatch")
        signed.append(stage)
    for path in signed:
        subprocess.run(["codesign", "--verify", "--strict", path], check=True)
    destination = pathlib.Path(sys.argv[2])
    destination.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsync", "-a", str(work / name) + "/", destination], check=True)
    print(destination / "nexuscua")
