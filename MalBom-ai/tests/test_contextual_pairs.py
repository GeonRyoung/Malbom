import unittest

from scripts.contextual_pairs import build_pairs


class ContextualPairsTest(unittest.TestCase):
    def run_pairs(self, text, tokens, **extra):
        return build_pairs(
            dict(
                text=text,
                referenceText=text,
                modelVersion="test",
                observations=[{"token": t} for t in tokens.split()],
                **extra,
            )
        )

    def test_all_pairs_and_phone_context(self):
        report = self.run_pairs("국물 지혜", "k0 uu ng mm uu ll c0 ii h0 ee")
        self.assertEqual(len(report["pairs"]), 10)
        pair = report["pairs"][2]
        self.assertEqual((pair["target"], pair["observed"]), ("kf", "ng"))
        self.assertEqual(pair["phoneticContext"]["slot"], "coda")
        self.assertEqual(pair["phoneticContext"]["right"], "mm")
        self.assertEqual(pair["phoneticContext"]["rightBoundary"], "syllable")
        self.assertEqual(report["pairs"][-1]["phoneticContext"]["onset"], "h0")

    def test_gaps_and_unknown_mapping(self):
        report = self.run_pairs("나무", "nn aa mm uu k0")
        self.assertEqual(report["pairs"][-1]["operation"], "insertion")
        report = self.run_pairs("나무", "")
        self.assertTrue(all(p["operation"] == "deletion" for p in report["pairs"]))
        report = self.run_pairs("나무", "aa", referencePhones=["aa"])
        self.assertIsNone(report["pairs"][0]["context"])

    def test_reject_blank_and_excess(self):
        with self.assertRaises(ValueError):
            self.run_pairs("나무", "<blank>")
        with self.assertRaises(ValueError):
            self.run_pairs("나무", " ".join(["aa"] * 513))

    def test_free_speech_without_target(self):
        report = self.run_pairs("", "nn aa mm uu", referenceSource="none")
        self.assertEqual(report["schemaVersion"], "2")
        self.assertTrue(all(p["target"] is None for p in report["pairs"]))

    def test_arbitrary_transcript_and_pause_boundaries(self):
        from scripts.contextual_pairs import positions

        text = "매일 새벽에 창문을 열고 공기를 마셔요."
        phones = [p["token"] for p in positions(text)]
        report = self.run_pairs(text, " ".join(phones), referenceSource="confirmed_transcript")
        self.assertEqual(len(report["pairs"]), len(phones))
        report = self.run_pairs("국. 물", "k0 uu ng mm uu ll")
        self.assertEqual(report["pairs"][2]["phoneticContext"]["rightBoundary"], "pause")

    def test_ambiguous_alignment_and_unsupported_text(self):
        report = self.run_pairs("", "aa", referencePhones=["aa", "aa"])
        self.assertTrue(
            all(
                not p["phoneticContext"]["reliable"]
                for p in report["pairs"]
                if p["phoneticContext"]
            )
        )
        with self.assertRaises(ValueError):
            self.run_pairs("hello123", "aa")


if __name__ == "__main__":
    unittest.main()
