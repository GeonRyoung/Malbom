"""코치 근거 목록이 기존 출시 점검(release_tools / evidence)을 그대로 거치는지 시험한다."""
import copy
import hashlib
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from coach_common import ENABLED_JSON, ROOT, ce, pilot_release, pkg, real_enabled  # noqa: E402

import evidence  # noqa: E402
import release_tools  # noqa: E402


def digest():
    with open(ENABLED_JSON, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def rec(eid, chunk_id, version="v1", code="SYN_CODE_A"):
    return {"evidence_id": eid, "version": version, "problem_codes": [code], "citable": True,
            "source_id": "x", "chunk_id": chunk_id, "excerpts": [{"excerpt_id": "s1", "text": "[합성] 문장 " + eid}]}


class PublicGate(unittest.TestCase):
    def setUp(self):
        self.src, self.chunks, self.enabled = evidence._fx()  # 기존 자체 시험이 쓰는 합성 목록

    def test_real_enabled_json_yields_empty_release(self):
        before = digest()
        # 켜진 항목이 하나도 없으면 어떤 레코드가 와도 목록은 비어 있다
        r = ce.build_public_release(real_enabled(), {}, [], [], [rec("KN-PRON-18", "kornorms-pron-18:art18")])
        self.assertEqual((len(r.manifest), len(r.store)), (0, 0))
        self.assertEqual(digest(), before)

    def test_real_public_stages_are_empty_and_real_public_release_is_closed(self):
        # 내부 시험(internal-test)에 자료를 켜도 공개 단계는 열리지 않아야 한다 (실제 데이터로 점검)
        with open(ENABLED_JSON, encoding="utf-8") as fh:
            enabled = json.load(fh)
        for stage in ("stage-1", "stage-2"):
            self.assertEqual(enabled[stage]["items"], [], stage)
            rel = ce.load_public_release(stage=stage)
            self.assertEqual((len(rel.manifest), len(rel.store)), (0, 0), stage)

    def test_only_enabled_chunks_with_coach_policies_are_kept(self):
        recs = [rec("E-OPEN", "open:a"), rec("E-PARA", "para:a"), rec("E-CARD", "card:a"),
                rec("E-INNER", "inner:a"), rec("E-OFF", "open:off"), rec("E-NONE", "nope:zz")]
        r = ce.build_public_release(self.enabled, self.src, self.chunks, [], recs)
        self.assertEqual(sorted(e for e, _ in r.manifest.entries), ["E-OPEN", "E-PARA"])
        self.assertEqual(r.chunk_ids, frozenset({"open:a", "para:a"}))
        self.assertEqual(r.mode, ce.MODE_PUBLIC)

    def test_gate_failure_fails_closed(self):
        bad = copy.deepcopy(self.enabled)
        bad["stage-1"]["items"].append("open:off")
        chunks = copy.deepcopy(self.chunks)
        next(c for c in chunks if c["chunk_id"] == "open:off")["review_status"] = "draft"
        with self.assertRaises(ValueError):
            ce.build_public_release(bad, self.src, chunks, [], [rec("E1", "open:a")])

    def test_unsettled_use_conditions_never_reach_public_stage(self):
        bad = copy.deepcopy(self.enabled)
        bad["stage-1"]["items"].append("unsettled:a")  # draft + 이용조건 미확정
        with self.assertRaises(ValueError):
            ce.build_public_release(bad, self.src, self.chunks, [], [rec("E1", "unsettled:a")])

    def test_internal_test_stage_is_not_a_public_stage(self):
        with self.assertRaises(ValueError):
            ce.build_public_release(self.enabled, self.src, self.chunks, [], [], stage="internal-test")

    def test_malformed_curated_record_raises_instead_of_skipping(self):
        bad = rec("E-OPEN", "open:a")
        bad["citable"] = "true"
        with self.assertRaises(pkg.EvidenceDataError):
            ce.build_public_release(self.enabled, self.src, self.chunks, [], [bad])

    @unittest.skipUnless(os.path.exists(os.path.join(ROOT, "data", "sources.json")), "실제 data/sources.json 없음")
    def test_real_repo_public_release_excludes_pilot(self):
        r = ce.load_public_release()
        self.assertFalse({e for e, _ in r.manifest.entries} & {"KN-PRON-18", "KN-PRON-19"})


class InternalPilotGate(unittest.TestCase):
    def setUp(self):
        self.bundle = pkg.load_internal_pilot(allow_internal_pilot=True)
        self.d = pkg.derive_gate_inputs(self.bundle)

    def validate(self, enabled=None, src=None, chunks=None):
        res = release_tools.validate(enabled or self.d["enabled"], src or self.d["src"], chunks or self.d["chunks"], [])
        return all(ok for _, ok, _ in res)

    def test_explicit_opt_in_required(self):
        for flag in (None, False, 1, "yes", "true"):
            with self.subTest(flag=flag):
                with self.assertRaises(pkg.PilotNotEnabled):
                    ce.build_internal_pilot_release(allow_internal_pilot=flag)
                with self.assertRaises(pkg.PilotNotEnabled):
                    pkg.load_internal_pilot(allow_internal_pilot=flag)
                with self.assertRaises(pkg.PilotNotEnabled):
                    pkg.make_pilot_release_loader(allow_internal_pilot=flag)
        with self.assertRaises(pkg.PilotNotEnabled):
            ce.build_internal_pilot_release()
        with self.assertRaises(pkg.PilotNotEnabled):
            pkg.load_internal_pilot()

    def test_import_alone_loads_nothing(self):
        # 패키지를 가져오는 것만으로 파일럿 상태가 생기지 않는다: 모듈 전역에 로드된 번들이 없다
        for mod in (pkg, pkg.pilot, pkg.retriever):
            self.assertFalse([n for n, v in vars(mod).items() if isinstance(v, (pkg.PilotBundle, pkg.EvidenceStore))], mod)

    def test_pilot_passes_the_existing_internal_test_gate(self):
        self.assertTrue(self.validate())
        r = pilot_release()
        self.assertEqual((r.mode, r.stage), (ce.MODE_INTERNAL_PILOT, "internal-test"))
        self.assertEqual(sorted(r.manifest.entries), [("KN-PRON-18", "v1"), ("KN-PRON-19", "v1")])
        self.assertEqual(r.chunk_ids, frozenset({"kornorms-pron-18:art18", "kornorms-pron-19:art19"}))

    def test_pilot_items_cannot_be_enabled_in_public_stages(self):
        items = self.d["enabled"]["internal-test"]["items"]
        for stage in ("stage-1", "stage-2"):
            e = copy.deepcopy(self.d["enabled"])
            e[stage]["items"] = list(items)
            self.assertFalse(self.validate(e), stage)  # draft 청크·이용조건 미확정
            with self.assertRaises(ValueError):
                evidence.make_context("stage-1", e, self.d["src"], self.d["chunks"], [])

    def test_gate_demands_decision_and_risk_acceptance(self):
        e = copy.deepcopy(self.d["enabled"])
        e["internal-test"]["decision"] = None
        self.assertFalse(self.validate(e))
        e = copy.deepcopy(self.d["enabled"])
        e["internal-test"]["risk_acceptance"] = {}
        self.assertFalse(self.validate(e))
        with self.assertRaises(ValueError):
            evidence.make_context("internal-test", e, self.d["src"], self.d["chunks"], [])

    def test_gate_rejects_rejected_or_excluded(self):
        chunks = copy.deepcopy(self.d["chunks"])
        chunks[0]["review_status"] = "rejected"
        self.assertFalse(self.validate(chunks=chunks))
        src = copy.deepcopy(self.d["src"])
        src[chunks[0]["source_id"]]["status"] = "excluded"
        self.assertFalse(self.validate(src=src))

    def test_use_conditions_stay_unsettled_so_public_gate_stays_closed(self):
        for s in self.d["src"].values():
            self.assertIsNone(s["commercial_use"])
            self.assertFalse(release_tools.source_gate(s))
        self.assertTrue(all(c["review_status"] == "draft" for c in self.d["chunks"]))

    def test_id_collision_with_real_registry_is_refused(self):
        sid = next(iter(self.d["src"]))
        with self.assertRaises(ValueError):
            ce.build_internal_pilot_release(allow_internal_pilot=True, real_src={sid: {}})
        with self.assertRaises(ValueError):
            ce.build_internal_pilot_release(allow_internal_pilot=True,
                                            real_chunks=[{"chunk_id": self.d["chunks"][0]["chunk_id"]}])

    def test_pilot_never_appears_in_public_enabled_json(self):
        with open(ENABLED_JSON, encoding="utf-8") as fh:
            text = fh.read()
        for needle in ("kornorms", "KN-PRON", "SPR-18", "SPR-19"):
            self.assertNotIn(needle, text)

    def test_official_card_goes_through_build_bundle(self):
        r = pilot_release()
        for (eid, ver), v in r.views.items():
            src = self.bundle.registry.get(self.bundle.store.get(eid, ver).source_id)
            self.assertEqual(v["official_quote"], src.official_quote)
            self.assertLessEqual(len(v["official_quote"]), 300)
            self.assertEqual(v["expert_review"], "not_reviewed")
            self.assertEqual(v["label"], pkg.NOT_REVIEWED_LABEL)
            self.assertTrue(v["url"].startswith("https://korean.go.kr/"))
        ctx = evidence.make_context("internal-test", self.d["enabled"], self.d["src"], self.d["chunks"], [])
        b = evidence.build_bundle({"segment_id": "t", "target": {"rule_ids": ["SPR-18"]}}, ctx)
        self.assertEqual(evidence.check_bundle(b, ctx), [])
        self.assertEqual([e["chunk_id"] for e in b["evidence"]], ["kornorms-pron-18:art18"])
        # 팀 작성 설명은 원문 필드가 아니므로 근거 묶음(evidence)에 들어가지 않는다
        self.assertNotIn("학문[항문]", json.dumps(b, ensure_ascii=False))

    def test_loader_gives_fresh_snapshots(self):
        load = pkg.make_pilot_release_loader(allow_internal_pilot=True)
        (s1, m1), (s2, m2) = load(), load()
        self.assertIsNot(s1, s2)
        base1, base2 = s1.lookups, s2.lookups
        s1.get("KN-PRON-18", "v1")
        self.assertEqual((s1.lookups - base1, s2.lookups - base2), (1, 0))
        self.assertEqual(m1.entries, m2.entries)


if __name__ == "__main__":
    unittest.main()