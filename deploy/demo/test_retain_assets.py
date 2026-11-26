import tempfile
import unittest
from pathlib import Path

from retain_assets import prepare_release


class RetainAssetsTest(unittest.TestCase):
    def test_open_tabs_keep_their_chunks_across_releases_and_retries(self):
        with tempfile.TemporaryDirectory() as directory:
            demo = Path(directory)

            def build(version):
                dist = demo / "releases" / version / "dist"
                assets = dist / "assets"
                assets.mkdir(parents=True)
                (assets / f"page-{version}.js").write_text(version)
                (assets / "common-font.woff").write_bytes(b"font")
                (dist / "index.html").write_text(version)
                return assets

            oldest = build("one")
            current = build("two")
            prepare_release(demo, current)
            latest = build("three")
            prepare_release(demo, latest)
            prepare_release(demo, latest)

            published = demo / "shared" / "assets"
            for version in ("one", "two", "three"):
                self.assertEqual((published / f"page-{version}.js").read_text(), version)
            self.assertTrue((published / "page-one.js").samefile(oldest / "page-one.js"))
            self.assertTrue((published / "common-font.woff").samefile(current / "common-font.woff"))
            self.assertFalse((demo / "shared" / "index.html").exists())
