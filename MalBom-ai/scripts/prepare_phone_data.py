"""Prepare real OLKAVS utterance audio, optional mouth crops, and weak phone labels."""

import argparse
import hashlib
import importlib.util
import json
import math
import shutil
import sys
import tarfile
import tempfile
import unicodedata
from collections import Counter, defaultdict, deque
from pathlib import Path, PurePosixPath

from scripts.index_utterances import read_annotation
from scripts.verify_upstream import ROOT

SAMPLE_RATE = 14400
LABEL_SOURCE = "weak_kog2p"
PHONES = ["<blank>", *(
    "k0 kk nn t0 tt rr mm p0 pp s0 ss c0 cc ch kh th ph h0 "
    "aa qq ya yq vv ee yv ye oo wa wq wo yo uu wv we wi yu xx xi ii "
    "kf nf tf ll mf pf ng"
).split()]
PHONE_IDS = {phone: index for index, phone in enumerate(PHONES)}
KOG2P_FILES = {
    "g2p.py": "6faff1192be77ef14a9351873a524f33b65dc56e",
    "rulebook.txt": "ba085315f7b1d2303a53fc70e6a5780d0fe9d93c",
}


def load_g2p(tool_dir):
    for name, expected in KOG2P_FILES.items():
        path = tool_dir / name
        if not path.is_file():
            raise FileNotFoundError(f"KoG2P file is missing: {path}")
        data = path.read_bytes()
        blob = b"blob " + str(len(data)).encode("ascii") + b"\0" + data
        if hashlib.sha1(blob).hexdigest() != expected:
            raise ValueError(f"KoG2P Git blob does not match the pinned version: {name}")
    spec = importlib.util.spec_from_file_location("olkavs_kog2p", tool_dir / "g2p.py")
    module = importlib.util.module_from_spec(spec)
    # The upstream module parses argv at import time.
    original_argv = sys.argv
    try:
        sys.argv = [str(tool_dir / "g2p.py")]
        spec.loader.exec_module(module)
    finally:
        sys.argv = original_argv
    rule_in, rule_out = module.readRules(3, str(tool_dir / "rulebook.txt"))
    return lambda text: module.graph2prono(text, rule_in, rule_out).split()


def normalized_text(text):
    words = []
    for char in unicodedata.normalize("NFC", text):
        if "가" <= char <= "힣":
            words.append(char)
        elif char.isspace() or char in ".,?!…~·\"'‘’“”":
            words.append(" ")
        else:
            return None
    return " ".join("".join(words).split()) or None


def choose_samples(rows, g2p, limits, train_archives, max_seconds, min_seconds=0.7):
    selected, rejected = [], Counter()
    for split, limit in limits.items():
        by_speaker = defaultdict(list)
        for row in rows:
            if row["split"] != split:
                continue
            if split == "train" and train_archives:
                if Path(row["source_tar"]).name not in train_archives:
                    continue
            by_speaker[row["speaker_id"]].append(row)
        queue = deque(iter(samples) for samples in by_speaker.values())
        accepted = 0
        while queue and (limit == 0 or accepted < limit):
            current = queue.popleft()
            for row in current:
                duration = row["end_sec"] - row["start_sec"]
                if duration < min_seconds or (max_seconds and duration > max_seconds):
                    rejected[f"{split}/duration"] += 1
                    continue
                text = normalized_text(row["text"])
                if not text:
                    rejected[f"{split}/unsupported_text"] += 1
                    continue
                phones = g2p(text)
                if not phones or any(phone not in PHONE_IDS or phone == "<blank>" for phone in phones):
                    rejected[f"{split}/unsupported_phone"] += 1
                    continue
                needed = len(phones) + sum(a == b for a, b in zip(phones, phones[1:]))
                if needed > math.floor(duration * 30):
                    rejected[f"{split}/ctc_length"] += 1
                    continue
                selected.append({**row, "normalized_text": text, "phones": phones,
                                 "phone_ids": [PHONE_IDS[phone] for phone in phones],
                                 "phone_label_source": LABEL_SOURCE})
                accepted += 1
                queue.append(current)
                break
        if not accepted or (limit and accepted != limit):
            raise ValueError(f"{split}: selected {accepted} utterances, requested {limit}")
    return selected, rejected


def find_members(archive, names):
    found = {}
    for member in archive:
        name = PurePosixPath(member.name).name
        if member.isfile() and name in names:
            if name in found:
                raise ValueError(f"ambiguous archive member: {name}")
            found[name] = member
    missing = names - found.keys()
    if missing:
        raise ValueError(f"missing archive members: {sorted(missing)}")
    return found


def write_audio(archive, member, rows, directory):
    import numpy as np
    import soundfile as sf
    import soxr

    with archive.extractfile(member) as raw, sf.SoundFile(raw) as source:
        for row in rows:
            start = round(row["start_sec"] * source.samplerate)
            end = round(row["end_sec"] * source.samplerate)
            if not 0 <= start < end <= len(source):
                row["preparation_exclusion"] = "audio_interval_exceeds_recording"
                continue
            source.seek(start)
            frames = source.read(end - start, dtype="float32", always_2d=True)
            if len(frames) != end - start or not np.isfinite(frames).all():
                raise ValueError(f"incomplete or non-finite audio: {row['id']}")
            mono = frames.mean(axis=1)
            if source.samplerate != SAMPLE_RATE:
                mono = soxr.resample(mono, source.samplerate, SAMPLE_RATE, quality="HQ")
            if not np.isfinite(mono).all() or mono.std() <= 1e-6:
                row["preparation_exclusion"] = "nonfinite_or_constant_waveform"
                continue
            relative = f"audio/{row['id']}.wav"
            sf.write(directory / relative, mono, SAMPLE_RATE, subtype="FLOAT")
            row.update(audio_path=relative, audio_samples=len(mono), audio_sample_rate=SAMPLE_RATE)


def video_frame_bounds(row, fps=None):
    frame_rate = row.get("mouth_fps", row["fps"]) if fps is None else fps
    if not math.isfinite(frame_rate) or frame_rate <= 0:
        raise ValueError("video frame rate must be finite and positive")
    return round(row["start_sec"] * frame_rate), round(row["end_sec"] * frame_rate)


def write_mouth_frames(archive, member, rows, dataset_root, directory):
    import cv2
    import numpy as np

    with tarfile.open(dataset_root / rows[0]["label_tar"], "r:") as labels:
        annotation = read_annotation(labels, labels.getmember(rows[0]["label_member"]))
    boxes = annotation["Bounding_box_info"]["Lip_bounding_box"]["xtl_ytl_xbr_ybr"]
    # OpenCV needs a seekable MP4 file. Only the selected recording is staged.
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        video_path = Path(temp) / "recording.mp4"
        with archive.extractfile(member) as raw, video_path.open("wb") as output:
            shutil.copyfileobj(raw, output, length=1024 * 1024)
        reader = cv2.VideoCapture(str(video_path))
        try:
            fps = reader.get(cv2.CAP_PROP_FPS)
            if not reader.isOpened() or abs(fps - rows[0]["fps"]) > 0.2:
                raise ValueError(f"video FPS mismatch for {member.name}: {fps}")
            for row in rows:
                if row.get("preparation_exclusion"):
                    continue
                start, end = video_frame_bounds(row, fps)
                if not 0 <= start < end <= len(boxes):
                    row["preparation_exclusion"] = "mouth_annotations_do_not_cover_interval"
                    continue
                if not reader.set(cv2.CAP_PROP_POS_FRAMES, start):
                    raise ValueError(f"cannot seek video for {row['id']}")
                frames = []
                for box in boxes[start:end]:
                    ok, frame = reader.read()
                    if not ok:
                        row["preparation_exclusion"] = "incomplete_video_interval"
                        break
                    # The supplied A-view labels store top, left, bottom, right.
                    y1, x1, y2, x2 = map(int, box)
                    crop = frame[max(0, y1):min(frame.shape[0], y2),
                                 max(0, x1):min(frame.shape[1], x2)]
                    if crop.size == 0 or min(x2, y2) <= 0:
                        row["preparation_exclusion"] = "empty_lip_crop"
                        break
                    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
                    frames.append(cv2.resize(gray, (96, 96), interpolation=cv2.INTER_AREA))
                if row.get("preparation_exclusion"):
                    continue
                relative = f"mouth/{row['id']}.npy"
                np.save(directory / relative, np.stack(frames), allow_pickle=False)
                row.update(mouth_frames_path=relative, mouth_frames=len(frames), mouth_fps=fps)
        finally:
            reader.release()


def prepare(args):
    if (ROOT / "reports/local/training.pause").exists():
        raise SystemExit("Training is paused by request. Resume after clearing reports/local/training.pause.")
    if args.output.exists():
        raise FileExistsError(f"output already exists: {args.output}")
    if (min(args.train_limit, args.validation_limit, args.min_seconds, args.max_seconds) < 0
            or not all(math.isfinite(value) for value in (args.min_seconds, args.max_seconds))
            or args.video_limit < -1
            or (args.max_seconds and args.max_seconds < args.min_seconds)):
        raise ValueError("invalid sample limits or duration interval")
    inventory = json.loads(args.inventory.read_text(encoding="utf-8"))
    dataset_root = Path(inventory["data_root"])
    with args.index.open(encoding="utf-8") as stream:
        rows = [json.loads(line) for line in stream if line.strip()]
    requested_splits = getattr(args, "split", None) or ["train", "validation"]
    if len(set(requested_splits)) != len(requested_splits):
        raise ValueError("duplicate preparation splits")
    if "test" in requested_splits and requested_splits != ["test"]:
        raise ValueError("prepare the test split separately from train/validation")
    available_limits = {"train": args.train_limit, "validation": args.validation_limit,
                        "test": getattr(args, "test_limit", 0)}
    limits = {split: available_limits[split] for split in requested_splits}
    if any(limit < 0 for limit in limits.values()):
        raise ValueError("sample limits must be nonnegative")
    selected, rejected = choose_samples(
        rows, load_g2p(args.g2p_dir), limits,
        set(args.train_archive), args.max_seconds, args.min_seconds,
    )
    by_archive = defaultdict(list)
    for row in selected:
        by_archive[row["source_tar"]].append(row)
    video_rows = selected if args.video_limit == -1 else selected[:args.video_limit]
    video_ids = {row["id"] for row in video_rows}
    print(f"Selected {dict(Counter(row['split'] for row in selected))}; "
          f"mouth crops={len(video_ids)}; exclusions={dict(rejected)}", flush=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    directory = args.output.with_name(f".{args.output.name}.partial")
    identity = {
        "index_sha256": hashlib.sha256(args.index.read_bytes()).hexdigest(),
        "g2p_blob_ids": KOG2P_FILES,
        "dataset_root": str(dataset_root.resolve()),
        "train_limit": args.train_limit, "validation_limit": args.validation_limit,
        "train_archives": sorted(args.train_archive), "video_limit": args.video_limit,
        "min_seconds": args.min_seconds, "max_seconds": args.max_seconds,
        "mouth_box_order": "top_left_bottom_right",
    }
    if requested_splits != ["train", "validation"]:
        identity.update(splits=requested_splits, test_limit=getattr(args, "test_limit", 0))
    # Dataset preparation uses POSIX locks; camera G2P also imports this module
    # on Windows and does not need the dataset writer.
    import fcntl

    lock_path = args.output.with_name(f".{args.output.name}.lock")
    with lock_path.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.output.exists():
            raise FileExistsError(f"output already exists: {args.output}")
        state_path = directory / "preparation.json"
        if directory.exists():
            if not args.resume:
                raise FileExistsError(f"partial preparation exists; use --resume: {directory}")
            if json.loads(state_path.read_text(encoding="utf-8")) != identity:
                raise ValueError("partial preparation was created with different inputs or options")
        else:
            directory.mkdir()
            state_path.write_text(json.dumps(identity, indent=2) + "\n", encoding="utf-8")
        (directory / "audio").mkdir(exist_ok=True)
        (directory / "progress").mkdir(exist_ok=True)
        if video_ids:
            (directory / "mouth").mkdir(exist_ok=True)
        for source, archive_rows in by_archive.items():
            audio_groups, video_groups = defaultdict(list), defaultdict(list)
            for row in archive_rows:
                audio_groups[row["audio_name"]].append(row)
                if row["id"] in video_ids:
                    video_groups[row["video_name"]].append(row)
            print(f"{Path(source).name}: checking {len(archive_rows)} utterances", flush=True)
            with tarfile.open(dataset_root / source, "r:") as archive:
                members = find_members(archive, audio_groups.keys() | video_groups.keys())
                for kind, groups in (("audio", audio_groups), ("mouth", video_groups)):
                    reused = 0
                    for index, (name, group) in enumerate(groups.items(), start=1):
                        key = hashlib.sha256(f"{source}/{kind}/{name}".encode()).hexdigest()
                        marker = directory / "progress" / f"{key}.json"
                        source_stat = (dataset_root / source).stat()
                        label_stat = (dataset_root / group[0]["label_tar"]).stat()
                        fingerprint = [source_stat.st_size, source_stat.st_mtime_ns,
                                       label_stat.st_size, label_stat.st_mtime_ns]
                        completed = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
                        path_key = "audio_path" if kind == "audio" else "mouth_frames_path"
                        cached = completed.get("rows", [])
                        valid_cache = (completed.get("source_fingerprint") == fingerprint
                                       and {row["id"] for row in cached} == {row["id"] for row in group}
                                       and all(row.get("preparation_exclusion") or
                                               (row.get(path_key) and (directory / row[path_key]).is_file())
                                               for row in cached))
                        if valid_cache:
                            reused += 1
                            saved = {row["id"]: row for row in cached}
                            for row in group:
                                row.update(saved[row["id"]])
                        else:
                            if kind == "audio":
                                write_audio(archive, members[name], group, directory)
                            else:
                                write_mouth_frames(archive, members[name], group, dataset_root, directory)
                            temporary = marker.with_suffix(".tmp")
                            temporary.write_text(json.dumps({"source_fingerprint": fingerprint,
                                                             "rows": group}, ensure_ascii=False),
                                                 encoding="utf-8")
                            temporary.replace(marker)
                            print(f"{Path(source).name}: {kind} prepared {index}/{len(groups)} recordings",
                                  flush=True)
                    print(f"{Path(source).name}: {kind} reused {reused}, "
                          f"prepared {len(groups) - reused} recordings", flush=True)
        excluded = [row for row in selected if row.get("preparation_exclusion")]
        selected = [row for row in selected if not row.get("preparation_exclusion")]
        if {row["split"] for row in selected} != set(requested_splits):
            raise ValueError("media checks left an empty requested split")
        with (directory / "exclusions.jsonl").open("w", encoding="utf-8") as stream:
            for row in excluded:
                stream.write(json.dumps(row, ensure_ascii=False) + "\n")
                for key in ("audio_path", "mouth_frames_path"):
                    if row.get(key):
                        (directory / row[key]).unlink(missing_ok=True)
        with (directory / "manifest.jsonl").open("w", encoding="utf-8") as stream:
            for row in selected:
                stream.write(json.dumps(row, ensure_ascii=False) + "\n")
        meta = {"counts": dict(Counter(row["split"] for row in selected)), "phones": PHONES,
                "blank_id": 0, "sample_rate": SAMPLE_RATE, "g2p_blob_ids": KOG2P_FILES,
                "label_source": LABEL_SOURCE, "rejected_during_selection": dict(rejected),
                "mouth_crops": sum(bool(row.get("mouth_frames_path")) for row in selected),
                "rejected_during_preparation": dict(Counter(
                    row["preparation_exclusion"] for row in excluded)),
                "train_archives": sorted(args.train_archive),
                "mouth_box_order": "top_left_bottom_right" if video_ids else None,
                "min_seconds": args.min_seconds, "max_seconds": args.max_seconds}
        meta["splits"] = requested_splits
        (directory / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        directory.rename(args.output)
    return meta


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", type=Path, default=ROOT / "reports/local/data_inventory.json")
    parser.add_argument("--index", type=Path, default=ROOT / "manifests/olkavs_utterances.jsonl")
    parser.add_argument("--g2p-dir", type=Path, default=ROOT / "data/tools/KoG2P")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--train-archive", action="append", default=[])
    parser.add_argument("--train-limit", type=int, default=24, help="0 selects all eligible rows")
    parser.add_argument("--validation-limit", type=int, default=8, help="0 selects all eligible rows")
    parser.add_argument("--split", choices=("train", "validation", "test"), action="append",
                        help="default: train and validation; prepare test separately")
    parser.add_argument("--test-limit", type=int, default=0, help="0 selects all eligible test rows")
    parser.add_argument("--min-seconds", type=float, default=0.7)
    parser.add_argument("--max-seconds", type=float, default=5, help="0 disables the upper duration limit")
    parser.add_argument("--video-limit", type=int, default=0, help="-1 prepares every selected mouth clip")
    parser.add_argument("--resume", action="store_true", help="resume a matching partial preparation")
    args = parser.parse_args()
    print(json.dumps(prepare(args), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
