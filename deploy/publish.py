"""Publish a versioned Vite build behind the existing production WAS Nginx."""

import argparse
import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen


def replace_index(path, content):
    fd, name = tempfile.mkstemp(dir=path.parent)
    staged = Path(name)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
        staged.chmod(0o644)
        os.replace(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def publish(dist, sha, root, origin):
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Expected a full Git commit SHA")
    index = (dist / "index.html").read_bytes()
    prefix = f"/web-releases/{sha}/"
    if prefix.encode() not in index:
        raise ValueError("Vite build has the wrong base path")

    def fetch(path):
        with urlopen(origin + path, timeout=10) as response:
            return response.read()

    if json.loads(fetch("/api/v1/health")).get("status") != "ok":
        raise RuntimeError("WAS health check failed")
    releases = root / "web-releases"
    releases.mkdir(exist_ok=True)
    release = releases / sha
    if not release.exists():
        with tempfile.TemporaryDirectory(dir=root) as staging:
            candidate = Path(staging) / "release"
            shutil.copytree(dist, candidate)
            candidate.chmod(0o755)
            candidate.rename(release)
    if fetch(prefix + "index.html") != index:
        raise RuntimeError("Nginx did not serve the expected versioned build")
    assets = [path for path in re.findall(r'(?:src|href)="([^"]+)"', index.decode())
              if path.startswith(prefix)]
    assets.extend(prefix + path.relative_to(dist).as_posix() for path in (dist / "models").rglob("*.onnx"))
    for url in assets:
        expected = (dist / url.removeprefix(prefix)).stat().st_size
        with urlopen(Request(origin + url, method="HEAD"), timeout=10) as response:
            if response.headers.get("Content-Length") != str(expected):
                raise RuntimeError(f"Incomplete release asset: {url}")

    entry = root / "index.html"
    previous = entry.read_bytes() if entry.exists() else None
    replace_index(entry, index)
    try:
        if fetch("/") != index or fetch("/kid/practice/recording") != index:
            raise RuntimeError("Web entry or kid recording route failed")
    except Exception:
        if previous is None:
            entry.unlink(missing_ok=True)
        else:
            replace_index(entry, previous)
        raise
    # Keep the active build, the previous entry's assets, and two recent builds.
    others = sorted((p for p in releases.iterdir() if p.is_dir() and not p.is_symlink()
                     and re.fullmatch(r"[0-9a-f]{40}", p.name) and p != release),
                    key=lambda p: p.stat().st_mtime, reverse=True)
    for old in others[2:]:
        if not previous or f"/web-releases/{old.name}/".encode() not in previous:
            shutil.rmtree(old)
    print(f"Published {sha}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("sha")
    parser.add_argument("--root", type=Path, default=Path("/opt/malbom-web"))
    parser.add_argument("--origin", default="http://127.0.0.1:80")
    args = parser.parse_args()
    publish(args.dist, args.sha, args.root, args.origin)
