"""WAS 로 넘기는 coach-release.v1 스냅샷: 점검을 통과한 것만 나가고, 변조·옵트인 누락은 닫힌다."""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from coach_common import APPROVED18, REF18, ROOT, ce, pilot_release, pilot_report, pkg, real_enabled  # noqa: E402

import evidence  # noqa: E402


class Snapshot(unittest.TestCase):
    def setUp(self):
        self.snap = ce.export_snapshot(pilot_release())

    def test_pilot_snapshot_roundtrip_and_requires_opt_in(self):
        self.assertEqual((self.snap["mode"], self.snap["public"], self.snap["stage"]), ("internal_pilot", False, "internal-test"))
        with self.assertRaises(pkg.PilotNotEnabled):
            pkg.load_release_snapshot(self.snap)
        with self.assertRaises(pkg.PilotNotEnabled):
            pkg.load_release_snapshot(self.snap, allow_internal_pilot=1)
        store, manifest = pkg.load_release_snapshot(json.dumps(self.snap), allow_internal_pilot=True)
        res = pkg.retrieve_evidence(ce.build_request(pilot_report(), [REF18], APPROVED18), store, manifest)
        self.assertEqual(res.citation_ids, frozenset({"KN-PRON-18@v1#e1"}))

    def test_fresh_stores_per_load(self):
        (s1, _), (s2, _) = (pkg.load_release_snapshot(self.snap, allow_internal_pilot=True) for _ in range(2))
        self.assertIsNot(s1, s2)

    def test_tampering_is_detected(self):
        def mutate(fn):
            s = copy.deepcopy(self.snap)
            fn(s)
            with self.assertRaises(pkg.EvidenceDataError):
                pkg.load_release_snapshot(s, allow_internal_pilot=True)
        mutate(lambda s: s["records"][0]["excerpts"][0].update(text="바꾼 문장"))
        mutate(lambda s: s["manifest"].append(["KN-PRON-99", "v1"]))
        mutate(lambda s: s.update(public=True))
        mutate(lambda s: s.update(mode="public"))
        mutate(lambda s: s.update(schema="coach-release.v0"))
        mutate(lambda s: s.update(digest="0" * 64))
        mutate(lambda s: s.update(records="x"))

    def test_manifest_without_version_is_refused(self):
        s = copy.deepcopy(self.snap)
        s["manifest"][0] = [s["manifest"][0][0], ""]
        s["digest"] = pkg.snapshot_digest(s["records"], s["manifest"])
        with self.assertRaises(pkg.EvidenceDataError):
            pkg.load_release_snapshot(s, allow_internal_pilot=True)

    def test_public_snapshot_from_empty_real_enabled_json_is_empty_and_closed(self):
        rel = ce.build_public_release(real_enabled(), {}, [], [], [])
        snap = ce.export_snapshot(rel)
        self.assertEqual((snap["mode"], snap["public"], snap["manifest"]), ("public", True, []))
        store, manifest = pkg.load_release_snapshot(snap)
        res = pkg.retrieve_evidence(ce.build_request(pilot_report(), [REF18], APPROVED18), store, manifest)
        self.assertEqual((res.status, res.documents), (pkg.NO_EVIDENCE, ()))

    def test_public_snapshot_contains_only_gate_passed_records(self):
        src, chunks, enabled = evidence._fx()
        recs = [{"evidence_id": "E-OPEN", "version": "v1", "problem_codes": ["SYN_CODE_A"], "citable": True,
                 "chunk_id": "open:a", "excerpts": [{"excerpt_id": "s1", "text": "[합성] 문장"}]},
                {"evidence_id": "E-OFF", "version": "v1", "problem_codes": ["SYN_CODE_A"], "citable": True,
                 "chunk_id": "open:off", "excerpts": [{"excerpt_id": "s1", "text": "[합성] 문장"}]}]
        snap = ce.export_snapshot(ce.build_public_release(enabled, src, chunks, [], recs))
        self.assertEqual(snap["manifest"], [["E-OPEN", "v1"]])
        self.assertEqual(snap["gate"]["chunk_ids"], ["open:a"])
        self.assertTrue(pkg.load_release_snapshot(snap)[1].enables("E-OPEN", "v1"))

    def test_cli_export_writes_pilot_only_when_asked(self):
        script = os.path.join(ROOT, "scripts", "coach_evidence.py")
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "pilot.json")
            r = subprocess.run([sys.executable, "-B", script, "export", "--out", out, "--internal-pilot"],
                               capture_output=True, text=True, env=dict(os.environ, PYTHONPATH=os.pathsep.join(sys.path)))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            with open(out, encoding="utf-8") as fh:
                data = json.load(fh)
            self.assertEqual((data["mode"], len(data["manifest"])), ("internal_pilot", 2))
            pkg.load_release_snapshot(data, allow_internal_pilot=True)
            # 공개 단계 내보내기는 실제 data/sources.json 이 없으면(스냅샷) 쓰지 않고 실패한다
            if not os.path.exists(os.path.join(ROOT, "data", "sources.json")):
                out2 = os.path.join(d, "public.json")
                r = subprocess.run([sys.executable, "-B", script, "export", "--out", out2],
                                   capture_output=True, text=True, env=dict(os.environ, PYTHONPATH=os.pathsep.join(sys.path)))
                self.assertEqual(r.returncode, 1)
                self.assertFalse(os.path.exists(out2))


if __name__ == "__main__":
    unittest.main()
