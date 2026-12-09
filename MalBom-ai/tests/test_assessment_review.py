"""Synthetic annotations only: never writes ratings into the real review queue."""
import hashlib
import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote

import numpy as np

from scripts.assessment_review import AssessmentReview, ReviewError, csv_bytes
from scripts.phone_lab import LabHandler, PhoneLab


class AssessmentReviewTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.corpus = self.root/"corpus"
        self.corpus.mkdir()
        self.bundle = self.root/"features"
        (self.bundle/"features").mkdir(parents=True)
        samples, utterances, events = [], [], []
        for split,speaker,count in (("train","a",3),("validation","b",2)):
            sample_id = f"{split}_fixture"
            audio, mouth = f"{sample_id}.wav", f"{sample_id}.npy"
            (self.corpus/audio).write_bytes(b"RIFFsynthetic-media-fixture")
            np.save(self.corpus/mouth,np.full((4,96,96),123,np.uint8))
            samples.append({"id":sample_id,"split":split,"speaker_id":speaker,"text":"합성 테스트 문장",
                            "audio_path":audio,"mouth_frames_path":mouth,"mouth_frames":4,
                            "mouth_fps":2,"start_sec":0,"audio_sample_rate":16000})
            relative = f"features/{sample_id}.npz"
            utterances.append({"id":sample_id,"split":split,"speaker_id":speaker,"text":"합성 테스트 문장",
                               "duration_sec":2,"feature_file":relative,"events":count})
            values = np.arange(count*2,dtype=np.float32).reshape(count,2)
            np.savez_compressed(self.bundle/relative,observed_mean=values,context_mean=values+1,
                                observed_mask=np.array([True,True,False][:count]),
                                assessment_targets=np.full(count,-100,np.int64),
                                assessment_loss_mask=np.zeros(count,np.bool_))
            for index in range(count):
                deletion = index == 2
                operation = "deletion" if deletion else "match" if index == 0 else "substitution"
                events.append({"segment_id":f"{sample_id}:{index:04d}","sample_id":sample_id,
                               "split":split,"speaker_id":speaker,"feature_file":relative,"event_index":index,
                               "operation":operation,"target_phone":"aa","predicted_phone":None if deletion else "aa",
                               "start_sec":None if deletion else 0.1,"end_sec":None if deletion else 0.3,
                               "playback":{"start_sec":0,"end_sec":0.5},"reviewed":False,
                               "assessment_label":None,"assessment_loss_mask":False})
        # Not selected in the review queue. It must never be exposed through review media.
        samples.append({"id":"unselected_test","split":"test","speaker_id":"c"})
        corpus_bytes = ("\n".join(json.dumps(row) for row in samples)+"\n").encode()
        (self.corpus/"manifest.jsonl").write_bytes(corpus_bytes)
        identity = {"source_manifest_sha256":hashlib.sha256(corpus_bytes).hexdigest(),"test":"synthetic"}
        self.bundle_id = hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()
        meta = {"format":"assessment_segment_features_v1","identity":identity,"feature_bundle_id":self.bundle_id,
                "source_bundle":str(self.corpus),"feature_dim":2}
        (self.bundle/"meta.json").write_text(json.dumps(meta))
        queue = []
        for event in events:
            event["feature_bundle_id"] = self.bundle_id
            queue.append({"feature_bundle_id":self.bundle_id,"segment_id":event["segment_id"],
                          "sample_id":event["sample_id"],"split":event["split"],"speaker_id":event["speaker_id"],
                          "candidate_operation":event["operation"],"target_phone":"aa",
                          "predicted_phone":event["predicted_phone"] or "","assessment_label":"",
                          "reviewed":"False","annotator_id":"","notes":""})
        for name,rows in (("utterances.jsonl",utterances),("events.jsonl",events)):
            (self.bundle/name).write_text("\n".join(json.dumps(row) for row in rows)+"\n")
        (self.bundle/"review_queue.csv").write_bytes(csv_bytes(list(queue[0]),queue))
        self.store = AssessmentReview(self.bundle)

    def payload(self, segment="train_fixture:0000", **changes):
        return {"segment_id":segment,"feature_bundle_id":self.bundle_id,
                "expected_revision":self.store.status()["revision"],"reviewed":False,**changes}

    def test_queue_starts_unrated_and_supports_filters_and_scoped_media(self):
        stats = self.store.status()
        self.assertEqual((stats["total"],stats["reviewed"],stats["pending"],stats["drafts"]),(5,0,5,0))
        self.assertIsNone(self.store.item("train_fixture:0000")["review"]["assessment_label"])
        self.assertEqual(len(self.store.list_items(split="validation")["items"]),2)
        self.assertEqual(len(self.store.list_items(operation="deletion")["items"]),1)
        self.assertEqual(len(self.store.list_items(q="TRAIN_FIXTURE")["items"]),3)
        self.assertEqual(self.store.sample("train_fixture")["split"],"train")
        with self.assertRaises(ReviewError) as raised:
            self.store.sample("unselected_test")
        self.assertEqual(raised.exception.status,404)
        with self.assertRaises(ReviewError):
            self.store.list_items(split="test")

    def test_draft_final_persistence_and_history(self):
        original = self.store.export_csv()
        draft = self.store.save(self.payload(assessment_label="needs_practice",notes="사람의 합성 검수 fixture"))
        self.assertEqual(draft["item"]["state"],"draft")
        self.assertEqual(draft["stats"]["reviewed"],0)
        final = self.store.save(self.payload(reviewed=True,annotator_id="test-human"))
        self.assertEqual(final["stats"]["reviewed"],1)
        self.assertTrue(final["item"]["review"]["reviewed"])
        self.assertEqual(AssessmentReview(self.bundle).item("train_fixture:0000")["review"]["notes"],"사람의 합성 검수 fixture")
        history = self.bundle/"review_history"
        for data in (original,self.store.export_csv()):
            self.assertEqual((history/f"{hashlib.sha256(data).hexdigest()}.csv").read_bytes(),data)
        self.assertEqual(len(self.store.list_items(status="reviewed")["items"]),1)

    def test_stale_revision_cannot_overwrite_another_review(self):
        stale = self.payload(assessment_label="acceptable",reviewed=True,annotator_id="old-window")
        self.store.save(self.payload(notes="new window"))
        before = self.store.export_csv()
        with self.assertRaises(ReviewError) as raised:
            self.store.save(stale)
        self.assertEqual(raised.exception.status,409)
        self.assertEqual(self.store.export_csv(),before)
        with self.assertRaises(ReviewError):
            self.store.link(stale)

    def test_invalid_review_never_changes_csv(self):
        cases = [dict(reviewed=True),dict(reviewed=True,assessment_label="acceptable"),dict(reviewed="true"),
                 dict(assessment_label="match"),dict(annotator_id="x"*101),dict(notes="x"*4001),
                 dict(error_type="not-a-type"),dict(reviewed_start_sec=0.2),
                 dict(reviewed_start_sec=0.3,reviewed_end_sec=0.2),
                 dict(reviewed_start_sec=0.1,reviewed_end_sec="nan"),
                 dict(reviewed_start_sec=0.1,reviewed_end_sec=3),
                 dict(feature_bundle_id="wrong"),dict(segment_id="unknown")]
        original = self.store.export_csv()
        for changes in cases:
            with self.subTest(changes=changes), self.assertRaises(ReviewError):
                self.store.save(self.payload(**changes))
            self.assertEqual(self.store.export_csv(),original)

    def test_manual_times_and_type_are_draft_without_auto_filling_labels(self):
        item = self.store.save(self.payload(error_type="distortion",reviewed_start_sec=0.1,reviewed_end_sec=0.4))["item"]
        self.assertEqual(item["state"],"draft")
        self.assertIsNone(item["review"]["assessment_label"])
        self.assertEqual(item["review"]["reviewed_interval"],[0.1,0.4])

    def test_link_uses_only_final_reviews_preserves_features_and_split_masks(self):
        for split in ("train","validation"):
            for index,label in enumerate(("acceptable","needs_practice")):
                self.store.save(self.payload(f"{split}_fixture:{index:04d}",reviewed=True,
                                             assessment_label=label,annotator_id="synthetic-human"))
        self.store.save(self.payload("train_fixture:0002",assessment_label="needs_practice",notes="DRAFT"))
        before = (self.bundle/"features/train_fixture.npz").read_bytes()
        report = self.store.link(self.payload())["report"]
        output = Path(report["output"])
        self.assertTrue(report["assessment_training_ready"])
        self.assertEqual((report["training_loss_events"],report["validation_metric_events"]),(2,2))
        self.assertEqual((self.bundle/"features/train_fixture.npz").read_bytes(),before)
        with np.load(output/"features/train_fixture.npz") as features:
            np.testing.assert_array_equal(features["assessment_loss_mask"],[True,True,False])
        with np.load(output/"features/validation_fixture.npz") as features:
            self.assertFalse(features["assessment_loss_mask"].any())
            self.assertTrue(features["assessment_validation_mask"].all())

    def test_unassessable_is_reviewed_but_does_not_become_binary_target(self):
        self.store.save(self.payload(reviewed=True,assessment_label="unassessable",annotator_id="test-human"))
        report = self.store.link(self.payload())["report"]
        self.assertEqual(report["reviewed_assessment_labels"],1)
        self.assertEqual(report["training_loss_events"],0)
        self.assertFalse(report["assessment_training_ready"])

    def http(self, method, path, payload=None, extra_headers=""):
        body = b"" if payload is None else json.dumps(payload).encode()
        request = (f"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nConnection: close\r\n"
                   f"Content-Length: {len(body)}\r\n{extra_headers}\r\n").encode()+body
        class Connection:
            def __init__(self): self.response = bytearray()
            def makefile(self,*args): return io.BytesIO(request)
            def sendall(self,data): self.response.extend(data)
            def settimeout(self,*args): pass
        class Handler(LabHandler):
            def log_message(self,*args): pass
        lab = PhoneLab.__new__(PhoneLab)
        lab.bundle, lab.review_bundle, lab._reviews = self.corpus, self.bundle, self.store
        lab.lock = threading.RLock()
        connection = Connection()
        Handler(connection,("127.0.0.1",30123),SimpleNamespace(server_port=8765,lab=lab))
        headers,data = bytes(connection.response).split(b"\r\n\r\n",1)
        return int(headers.split()[1]),headers,data

    def test_http_routes_media_range_save_conflict_export_and_origin(self):
        for path in ("/review","/review/","/review.js","/playback.js","/review.css"):
            self.assertEqual(self.http("GET",path)[0],200)
        status,_,data = self.http("GET","/api/review/items?split=train")
        self.assertEqual(status,200)
        self.assertEqual(len(json.loads(data)["items"]),3)
        status,_,data = self.http("GET","/api/review/item?id="+quote("train_fixture:0002"))
        self.assertEqual(json.loads(data)["event"]["start_sec"],None)
        status,headers,data = self.http("GET","/api/review/audio/train_fixture",extra_headers="Range: bytes=0-3\r\n")
        self.assertEqual((status,data),(206,b"RIFF"))
        self.assertIn(b"Content-Range: bytes 0-3/",headers)
        status,_,data = self.http("GET","/api/review/mouth/train_fixture?count=1")
        self.assertEqual(status,200)
        self.assertEqual(json.loads(data)["frame_count"],1)
        self.assertEqual(self.http("GET","/api/review/audio/unselected_test")[0],404)
        payload = self.payload(notes="HTTP synthetic draft")
        self.assertEqual(self.http("POST","/api/review/save",payload)[0],200)
        self.assertEqual(self.http("POST","/api/review/save",payload)[0],409)
        status,headers,data = self.http("GET","/api/review/export.csv")
        self.assertEqual((status,data),(200,self.store.export_csv()))
        self.assertIn(b"attachment;",headers)
        self.assertEqual(self.http("POST","/api/review/save",self.payload(),"Origin: https://example.com\r\n")[0],403)

    def test_changed_source_manifest_is_rejected(self):
        with (self.corpus/"manifest.jsonl").open("a") as stream:
            stream.write("\n")
        with self.assertRaises(ReviewError):
            AssessmentReview(self.bundle)


if __name__ == "__main__":
    unittest.main()
