"""Keep Vite's content-hashed assets available across atomic demo releases."""

import os
import sys
from pathlib import Path


def retain_assets(assets: Path, shared: Path) -> None:
    if not assets.is_dir():
        raise FileNotFoundError(assets)
    for source in assets.rglob("*"):
        if source.is_file():
            target = shared / "assets" / source.relative_to(assets)
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.link(source, target)
            except FileExistsError:
                # A previous release already published this content-hashed file.
                pass


def prepare_release(demo: Path, assets: Path) -> None:
    shared = demo / "shared"
    migrated = shared / ".backfilled"
    retain_assets(assets, shared)
    if not migrated.exists():
        for previous in (demo / "releases").glob("*/dist/assets"):
            if previous != assets:
                retain_assets(previous, shared)
        migrated.touch()


if __name__ == "__main__":
    prepare_release(Path.cwd(), Path(sys.argv[1]).resolve())
