import csv
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from scripts.link_assessment_labels import LABEL_ARRAYS, link_labels, local_file


class AssessmentLabelTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bundle = self.root / "source"
        (self.bundle / "features").mkdir(parents=True)
        identity = {"format":"test-fixture-identity","source":"synthetic-unit-test-only"}
        self.bundle_id = hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()
        meta = {"format":"assessment_segment_features_v1","feature_bundle_id":self.bundle_id,
                "identity":identity,"feature_dim":2,"reviewed_assessment_labels":0,
                "assessment_training_ready":False}
        (self.bundle/"meta.json").write_text(json.dumps(meta))
        utterances, events = [], []
        for split,speaker,count in (("train","a",3),("validation","b",2)):
            sample = f"{split}_fixture"
            relative = f"features/{sample}.npz"
            utterances.append({"id":sample,"split":split,"speaker_id":speaker,"feature_file":relative,
                               "duration_sec":2,"events":count})
            means = np.arange(count*2,dtype=np.float32).reshape(count,2)
            np.savez_compressed(self.bundle/relative,observed_mean=means,context_mean=means+1,
                                observed_mask=np.array([True,True,False][:count]),
                                assessment_targets=np.full(count,-100,np.int64),
                                assessment_loss_mask=np.zeros(count,np.bool_))
            for index in range(count):
                deletion = index == 2
                operation = "deletion" if deletion else "match" if index == 0 else "substitution"
                events.append({"segment_id":f"{sample}:{index:04d}","feature_bundle_id":self.bundle_id,
                               "sample_id":sample,"split":split,"speaker_id":speaker,
                               "feature_file":relative,"event_index":index,"operation":operation,
                               "target_phone":"aa","predicted_phone":None if deletion else "aa" if index == 0 else "mm",
                               "start_sec":None if deletion else 0.1,"end_sec":None if deletion else 0.3,
                               "assessment_label":None,"reviewed":False,"assessment_loss_mask":False})
        for name,rows in (("utterances.jsonl",utterances),("events.jsonl",events)):
            (self.bundle/name).write_text("\n".join(json.dumps(row) for row in rows)+"\n")
        self.events = {event["segment_id"]:event for event in events}
        self.reviews = self.root/"reviews.csv"
        self.output = self.root/"linked"

    def annotation(self, split="train", index=0, label="", reviewed="False", annotator="", **changes):
        event = self.events[f"{split}_fixture:{index:04d}"]
        return {"feature_bundle_id":self.bundle_id,"segment_id":event["segment_id"],
                "sample_id":event["sample_id"],"split":split,"speaker_id":event["speaker_id"],
                "candidate_operation":event["operation"],"target_phone":event["target_phone"],
                "predicted_phone":event["predicted_phone"] or "","assessment_label":label,
                "reviewed":reviewed,"annotator_id":annotator,"reviewed_start_sec":"",
                "reviewed_end_sec":"","error_type":"","notes":"",**changes}

    def write_reviews(self, rows):
        with self.reviews.open("w",encoding="utf-8-sig",newline="") as stream:
            writer = csv.DictWriter(stream,fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)

    def run_link(self, rows):
        self.write_reviews(rows)
        return link_labels(self.bundle,self.reviews,self.output)

    def test_reviewed_labels_join_and_validation_never_enables_training_loss(self):
        rows = [self.annotation(label="acceptable",reviewed="True",annotator="human-1"),
                self.annotation(index=1,label="needs_practice",reviewed="true",annotator="human-1"),
                self.annotation(index=2,label="unassessable",reviewed="1",annotator="human-2",
                                reviewed_start_sec="0.5",reviewed_end_sec="0.8"),
                self.annotation("validation",label="acceptable",reviewed="yes",annotator="human-1"),
                self.annotation("validation",index=1,label="needs_practice",reviewed="true",annotator="human-2")]
        result = self.run_link(rows)
        self.assertEqual(result["reviewed_assessment_labels"],5)
        self.assertEqual(result["training_loss_events"],2)
        self.assertEqual(result["validation_metric_events"],2)
        self.assertTrue(result["assessment_training_ready"])
        with np.load(self.output/"features/train_fixture.npz",allow_pickle=False) as data:
            np.testing.assert_array_equal(data["assessment_targets"],[0,1,-100])
            np.testing.assert_array_equal(data["assessment_loss_mask"],[True,True,False])
            np.testing.assert_array_equal(data["assessment_reviewed_mask"],[True,True,True])
            self.assertFalse(data["assessment_validation_mask"].any())
            self.assertFalse(data["observed_mask"][2])
            self.assertTrue(data["reviewed_interval_mask"][2])
        with np.load(self.output/"features/validation_fixture.npz",allow_pickle=False) as data:
            self.assertFalse(data["assessment_loss_mask"].any())
            self.assertTrue(data["assessment_validation_mask"].all())
        for name in ("train_fixture","validation_fixture"):
            with np.load(self.bundle/f"features/{name}.npz",allow_pickle=False) as original, np.load(
                    self.output/f"features/{name}.npz",allow_pickle=False) as linked:
                self.assertTrue((original["assessment_targets"]==-100).all())
                for key in original.files:
                    if key not in LABEL_ARRAYS:
                        np.testing.assert_array_equal(original[key],linked[key])

    def test_unreviewed_draft_is_preserved_but_never_enables_loss(self):
        result = self.run_link([self.annotation(label="needs_practice",reviewed="False")])
        self.assertEqual(result["linked_reviewed_annotations"],0)
        self.assertFalse(result["assessment_training_ready"])
        with np.load(self.output/"features/train_fixture.npz",allow_pickle=False) as data:
            self.assertFalse(data["assessment_loss_mask"].any())
            self.assertTrue((data["assessment_targets"]==-100).all())
        events = [json.loads(line) for line in (self.output/"events.jsonl").read_text().splitlines()]
        self.assertIsNone(events[0]["assessment_label"])
        self.assertEqual(events[0]["draft_assessment_label"],"needs_practice")

    def test_blank_queue_connects_without_creating_any_labels(self):
        result = self.run_link([self.annotation()])
        self.assertEqual(result["pending_csv_rows"],1)
        self.assertEqual(result["unreviewed_events"],5)
        self.assertEqual(result["reviewed_assessment_labels"],0)

    def test_wrong_feature_version_unknown_ids_and_duplicate_annotations_fail(self):
        invalid = [self.annotation(feature_bundle_id="wrong"),self.annotation(segment_id="unknown")]
        for row in invalid:
            with self.subTest(row=row):
                self.write_reviews([row])
                with self.assertRaises(ValueError):
                    link_labels(self.bundle,self.reviews,self.output)
                self.assertFalse(self.output.exists())
        self.write_reviews([self.annotation(),self.annotation()])
        with self.assertRaisesRegex(ValueError,"duplicate segment_id"):
            link_labels(self.bundle,self.reviews,self.output)

    def test_reviewed_requires_a_valid_label_and_real_annotator_field(self):
        for changes in ({"label":"","annotator":"human"}, {"label":"acceptable","annotator":""},
                        {"label":"automatic_match","annotator":"human"}):
            with self.subTest(changes=changes):
                self.write_reviews([self.annotation(reviewed="true",**changes)])
                with self.assertRaises(ValueError):
                    link_labels(self.bundle,self.reviews,self.output)

    def test_split_speaker_and_candidate_identity_cannot_be_rewritten(self):
        for changes in ({"split":"validation"},{"speaker_id":"b"},{"candidate_operation":"deletion"},
                        {"predicted_phone":"ii"}):
            with self.subTest(changes=changes):
                row = self.annotation(label="acceptable",reviewed="true",annotator="human")
                row.update(changes)
                self.write_reviews([row])
                with self.assertRaisesRegex(ValueError,"identity changed"):
                    link_labels(self.bundle,self.reviews,self.output)

    def test_invalid_or_unpaired_manual_times_are_rejected(self):
        for start,end in (("0.1",""),("nan","0.5"),("-1","0.5"),("0.3","0.2"),("0","3")):
            with self.subTest(start=start,end=end):
                self.write_reviews([self.annotation(label="acceptable",reviewed="true",annotator="human",
                                                    reviewed_start_sec=start,reviewed_end_sec=end)])
                with self.assertRaises(ValueError):
                    link_labels(self.bundle,self.reviews,self.output)

    def test_incremental_blank_rows_do_not_erase_existing_reviewed_labels(self):
        self.run_link([self.annotation(label="acceptable",reviewed="true",annotator="human",
                                       reviewed_start_sec="0",reviewed_end_sec="0.4")])
        self.write_reviews([self.annotation(),self.annotation(index=1,label="needs_practice",reviewed="true",annotator="second-human")])
        output = self.root/"second-version"
        report = link_labels(self.output,self.reviews,output)
        self.assertEqual(report["preserved_existing_labels"],1)
        self.assertEqual(report["training_loss_events"],2)
        with np.load(output/"features/train_fixture.npz",allow_pickle=False) as data:
            np.testing.assert_array_equal(data["assessment_targets"],[0,1,-100])
            self.assertTrue(data["reviewed_interval_mask"][0])

    def test_label_revision_creates_a_new_version_and_keeps_old_history(self):
        self.run_link([self.annotation(label="acceptable",reviewed="true",annotator="human")])
        self.write_reviews([self.annotation(label="needs_practice",reviewed="true",annotator="second-human")])
        output = self.root/"revision"
        report = link_labels(self.output,self.reviews,output)
        self.assertEqual(report["updated_reviewed_labels"],1)
        with np.load(self.output/"features/train_fixture.npz",allow_pickle=False) as original:
            self.assertEqual(original["assessment_targets"][0],0)
        with np.load(output/"features/train_fixture.npz",allow_pickle=False) as revised:
            self.assertEqual(revised["assessment_targets"][0],1)
        changes = [json.loads(line) for line in (output/"label_changes.jsonl").read_text().splitlines()]
        self.assertEqual(changes[0]["previous_label"],"acceptable")

    def test_numeric_labels_without_review_records_are_rejected(self):
        path = self.bundle/"features/train_fixture.npz"
        with np.load(path,allow_pickle=False) as data:
            arrays = {key:data[key] for key in data.files}
        arrays["assessment_targets"][0] = 1
        arrays["assessment_loss_mask"][0] = True
        np.savez_compressed(path,**arrays)
        self.write_reviews([self.annotation()])
        with self.assertRaisesRegex(ValueError,"lack matching reviewed"):
            link_labels(self.bundle,self.reviews,self.output)
        self.assertFalse(self.output.exists())

    def test_output_review_history_and_source_paths_are_protected(self):
        self.output.mkdir()
        marker = self.output/"notes.txt"
        marker.write_text("existing human notes")
        with self.assertRaises(FileExistsError):
            link_labels(self.bundle,self.reviews,self.output)
        self.assertEqual(marker.read_text(),"existing human notes")
        with self.assertRaises(ValueError):
            local_file(self.bundle,"../outside.npz")


if __name__ == "__main__":
    unittest.main()
