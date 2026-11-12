"""Local human review queue with durable CSV storage and optimistic revisions."""

import csv
import fcntl
import hashlib
import io
import json
import os
import tempfile
import threading
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from scripts.check_checkpoint import sha256
from scripts.link_assessment_labels import link_labels, parse_annotations


class ReviewError(ValueError):
    def __init__(self, message, code="invalid_review", status=400):
        super().__init__(message)
        self.code, self.status = code, status


def csv_bytes(columns, rows):
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=columns)
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode("utf-8-sig")


class AssessmentReview:
    def __init__(self, bundle):
        self.bundle = Path(bundle)
        self.queue_path = self.bundle / "review_queue.csv"
        self.meta = json.loads((self.bundle / "meta.json").read_text(encoding="utf-8"))
        identity = hashlib.sha256(json.dumps(self.meta["identity"], sort_keys=True).encode()).hexdigest()
        if identity != self.meta["feature_bundle_id"]:
            raise ReviewError("특징 묶음의 식별 정보가 일치하지 않습니다.")
        self.bundle_id = identity
        self.corpus = Path(self.meta["source_bundle"])
        if sha256(self.corpus / "manifest.jsonl") != self.meta["identity"]["source_manifest_sha256"]:
            raise ReviewError("검수할 녹음과 특징 묶음의 버전이 다릅니다.")
        self.utterances = self.read_rows(self.bundle / "utterances.jsonl", "id")
        self.events = self.read_rows(self.bundle / "events.jsonl", "segment_id")
        for event in self.events.values():
            sample = self.utterances.get(event["sample_id"])
            if (sample is None or event["feature_bundle_id"] != identity
                    or event["split"] not in {"train","validation"} or event["split"] != sample["split"]
                    or event["speaker_id"] != sample["speaker_id"]):
                raise ReviewError("검수 이벤트의 분할·화자·특징 식별 정보가 다릅니다.")
        with (self.corpus / "manifest.jsonl").open(encoding="utf-8") as stream:
            self.samples = {row["id"]:row for row in (json.loads(line) for line in stream if line.strip())
                            if row["id"] in self.utterances}
        if set(self.samples) != set(self.utterances):
            raise ReviewError("검수할 원본 문장을 찾을 수 없습니다.")
        if any(sample["split"] != self.utterances[key]["split"]
               or sample["speaker_id"] != self.utterances[key]["speaker_id"]
               for key,sample in self.samples.items()):
            raise ReviewError("특징과 원본 녹음의 화자·분할이 일치하지 않습니다.")
        self.lock = threading.RLock()
        self._read_queue()

    @staticmethod
    def read_rows(path, key):
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        result = {row[key]:row for row in rows}
        if len(rows) != len(result):
            raise ReviewError("검수 묶음에 중복된 식별자가 있습니다.")
        return result

    def _read_queue(self):
        data = self.queue_path.read_bytes()
        try:
            annotations = parse_annotations(data, self.bundle_id, self.events, self.utterances)
        except (ValueError, UnicodeError) as error:
            raise ReviewError(f"검토 CSV를 확인해 주세요: {error}") from error
        reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""))
        rows = [row for row in reader if any((value or "").strip() for value in row.values())]
        if len(rows) != len(annotations):
            raise ReviewError("검토 CSV의 행과 이벤트가 일치하지 않습니다.")
        return data, reader.fieldnames, rows, annotations, hashlib.sha256(data).hexdigest()

    @contextmanager
    def writing(self):
        with self.lock, (self.bundle / ".review_queue.lock").open("a+") as stream:
            fcntl.flock(stream, fcntl.LOCK_EX)
            yield

    def summary(self, annotations, revision):
        reviewed = [row for row in annotations.values() if row["reviewed"]]
        return {"total":len(annotations), "reviewed":len(reviewed), "pending":len(annotations)-len(reviewed),
                "drafts":sum(not row["reviewed"] and self.is_draft(row)
                             for row in annotations.values()),
                "labels":dict(Counter(row["assessment_label"] for row in reviewed)),
                "revision":revision, "feature_bundle_id":self.bundle_id}

    @staticmethod
    def is_draft(annotation):
        return any(annotation.get(key) for key in
                   ("assessment_label","notes","annotator_id","error_type","reviewed_interval"))

    def status(self):
        with self.lock:
            _, _, _, annotations, revision = self._read_queue()
            return self.summary(annotations, revision)

    def item_value(self, annotation, revision, detail=False):
        event = self.events[annotation["segment_id"]]
        sample = self.utterances[event["sample_id"]]
        state = "reviewed" if annotation["reviewed"] else "draft" if self.is_draft(annotation) else "pending"
        value = {"segment_id":event["segment_id"], "sample_id":event["sample_id"],
                 "text":sample["text"], "split":event["split"], "speaker_id":event["speaker_id"],
                 "candidate_operation":event["operation"], "target_phone":event["target_phone"],
                 "predicted_phone":event["predicted_phone"], "state":state,
                 "review":annotation, "revision":revision, "feature_bundle_id":self.bundle_id}
        if detail:
            sample_id = quote(event["sample_id"], safe="")
            value.update(event=event, sample=sample,
                         media={"kind":"prepared", "audio_url":f"/api/review/audio/{sample_id}",
                                "mouth_url":f"/api/review/mouth/{sample_id}", "playback_offset_sec":0})
        return value

    def list_items(self, *, status="all", split="all", operation="all", q=""):
        if (status not in {"all","pending","draft","reviewed"} or split not in {"all","train","validation"}
                or operation not in {"all","match","substitution","deletion","insertion"} or len(q)>300):
            raise ReviewError("검수 목록 필터를 확인해 주세요.")
        with self.lock:
            _, _, _, annotations, revision = self._read_queue()
            values = [self.item_value(annotation,revision) for annotation in annotations.values()]
            query = q.casefold().strip()
            items = [item for item in values if (status=="all" or item["state"]==status
                     or status=="pending" and item["state"]=="draft")
                     and (split=="all" or item["split"]==split)
                     and (operation=="all" or item["candidate_operation"]==operation)
                     and (not query or any(query in str(item[field]).casefold()
                                          for field in ("text","sample_id","speaker_id")))]
            return {"items":items, "stats":self.summary(annotations,revision)}

    def item(self, segment_id):
        with self.lock:
            _, _, _, annotations, revision = self._read_queue()
            if segment_id not in annotations:
                raise ReviewError("검수 후보를 찾을 수 없습니다.","review_not_found",404)
            return self.item_value(annotations[segment_id],revision,detail=True)

    def sample(self, sample_id):
        with self.lock:
            _, _, _, annotations, _ = self._read_queue()
            allowed = {self.events[key]["sample_id"] for key in annotations}
            if sample_id not in allowed:
                raise ReviewError("검수 목록에 있는 녹음만 재생할 수 있습니다.","review_media_not_found",404)
            return self.samples[sample_id]

    @staticmethod
    def check_revision(payload, current, bundle_id):
        if payload.get("feature_bundle_id") != bundle_id:
            raise ReviewError("다른 특징 묶음의 검수 요청입니다.")
        if payload.get("expected_revision") != current:
            raise ReviewError("다른 창이나 파일에서 저장 내용이 변경됐습니다. 현재 입력을 확인하고 최신 내용을 다시 불러와 주세요.",
                              "review_conflict",409)

    def history_snapshot(self, data):
        revision = hashlib.sha256(data).hexdigest()
        history = self.bundle / "review_history"
        history.mkdir(exist_ok=True)
        path = history / f"{revision}.csv"
        try:
            with path.open("xb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
        except FileExistsError:
            if path.read_bytes() != data:
                raise ReviewError("검수 이력의 해시가 일치하지 않습니다.")
        return path

    def save(self, payload):
        if not isinstance(payload,dict) or type(payload.get("reviewed")) is not bool:
            raise ReviewError("검수 완료 여부를 확인해 주세요.")
        for name,limit in (("assessment_label",40),("annotator_id",100),("notes",4000),("error_type",40)):
            value = payload.get(name, "")
            if value is not None and (not isinstance(value,str) or len(value)>limit):
                raise ReviewError("판정·평가자·메모 입력 길이를 확인해 주세요.")
        with self.writing():
            original, columns, rows, annotations, revision = self._read_queue()
            self.check_revision(payload,revision,self.bundle_id)
            segment_id = payload.get("segment_id")
            if not isinstance(segment_id,str) or segment_id not in annotations:
                raise ReviewError("검수 후보를 찾을 수 없습니다.","review_not_found",404)
            for column in ("reviewed_start_sec","reviewed_end_sec","error_type","notes"):
                if column not in columns:
                    columns.append(column)
                    for row in rows:
                        row[column] = ""
            row = next(row for row in rows if row["segment_id"]==segment_id)
            for column in ("assessment_label","annotator_id","notes","error_type","reviewed_start_sec","reviewed_end_sec"):
                value = payload.get(column, row.get(column, ""))
                row[column] = "" if value is None else str(value).strip()
            row["reviewed"] = "True" if payload["reviewed"] else "False"
            updated = csv_bytes(columns,rows)
            try:
                checked = parse_annotations(updated,self.bundle_id,self.events,self.utterances)
            except (ValueError,TypeError) as error:
                raise ReviewError(f"저장할 내용을 확인해 주세요: {error}") from error
            self.history_snapshot(original)
            self.history_snapshot(updated)
            next_revision = hashlib.sha256(updated).hexdigest()
            temporary = None
            try:
                with tempfile.NamedTemporaryFile(dir=self.bundle,prefix=".review-save-",suffix=".csv",delete=False) as stream:
                    temporary = Path(stream.name)
                    stream.write(updated)
                    stream.flush()
                    os.fsync(stream.fileno())
                if self.queue_path.read_bytes() != original:
                    raise ReviewError("저장 중 CSV가 변경됐습니다. 최신 내용을 다시 불러와 주세요.","review_conflict",409)
                temporary.replace(self.queue_path)
            finally:
                if temporary and temporary.exists():
                    temporary.unlink()
            return {"item":self.item_value(checked[segment_id],next_revision,detail=True),
                    "stats":self.summary(checked,next_revision),"saved":True}

    def export_csv(self):
        with self.lock:
            data, _, _, _, _ = self._read_queue()
            return data

    def link(self, payload):
        if not isinstance(payload,dict):
            raise ReviewError("올바른 라벨 연결 요청이 필요합니다.")
        with self.writing():
            data, _, _, annotations, revision = self._read_queue()
            self.check_revision(payload,revision,self.bundle_id)
            snapshot = self.history_snapshot(data)
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
            output = self.bundle.with_name(f"{self.bundle.name}_reviewed_{stamp}")
            result = link_labels(self.bundle,snapshot,output)
            return {"report":result,"stats":self.summary(annotations,revision),"source_revision":revision}
