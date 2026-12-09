"""Index frontal AI-Hub sentence annotations directly from the label TARs."""

import argparse
import json
import math
import sys
import tarfile
import tempfile
from collections import Counter
from pathlib import Path, PurePosixPath

from scripts.inventory_aihub import NAME
from scripts.verify_upstream import ROOT


def read_annotation(archive, member):
    with archive.extractfile(member) as stream:
        data = json.load(stream)
    if not isinstance(data, list) or len(data) != 1 or not isinstance(data[0], dict):
        raise ValueError(f"unexpected label structure in {member.name}")
    return data[0]


def index(inventory_path, output):
    inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
    root = Path(inventory["data_root"])
    paths = {row["archive"]: row["path"] for row in inventory["archives"]}
    counts, excluded, speakers, utterances = Counter(), Counter(), {}, set()
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", delete=False,
                                         dir=output.parent, prefix=f".{output.name}-") as stream:
            staging = Path(stream.name)
            for pair in inventory["pairs"]:
                split = pair["split"]
                label_path = paths[pair["label"]]
                source_path = paths[pair["source"]]
                before = counts[split]
                with tarfile.open(root / label_path, "r:") as archive:
                    for member in archive:
                        name = PurePosixPath(member.name).name
                        match = NAME.fullmatch(name)
                        if not (member.isfile() and name.endswith(".json") and match):
                            continue
                        if match["view"].upper() != "A":
                            continue
                        label = read_annotation(archive, member)
                        speaker = str(label["speaker_info"]["speaker_ID"]).upper()
                        if speaker != match["speaker"].upper():
                            raise ValueError(f"speaker mismatch in {member.name}")
                        if speakers.setdefault(speaker, split) != split:
                            raise ValueError(f"speaker {speaker} is present in multiple splits")
                        video = label["Video_info"]["video_Name"]
                        audio = label["Audio_info"]["Audio_Name"]
                        if video != name[:-5] + ".mp4" or audio != name[:-5] + ".wav":
                            raise ValueError(f"media names do not match {member.name}")
                        fps = float(label["Video_info"]["FPS"])
                        if not math.isfinite(fps) or fps <= 0:
                            raise ValueError(f"invalid FPS in {member.name}")
                        for item in label["Sentence_info"]:
                            start, end = float(item["start_time"]), float(item["end_time"])
                            text = item["sentence_text"].strip()
                            if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end):
                                excluded["invalid_interval"] += 1
                                continue
                            if not text:
                                excluded["empty_text"] += 1
                                continue
                            sample_id = f"{name[:-5]}_{int(item['ID']):04d}"
                            if sample_id in utterances:
                                raise ValueError(f"duplicate utterance {sample_id}")
                            utterances.add(sample_id)
                            row = {
                                "id": sample_id, "split": split, "speaker_id": speaker,
                                "view": "A", "text": text, "start_sec": start, "end_sec": end,
                                "fps": fps, "source_tar": source_path, "label_tar": label_path,
                                "label_member": member.name, "audio_name": audio, "video_name": video,
                            }
                            stream.write(json.dumps(row, ensure_ascii=False) + "\n")
                            counts[split] += 1
                print(f"{pair['label']} ({split}): {counts[split] - before} utterances",
                      file=sys.stderr, flush=True)
        staging.replace(output)
    except Exception:
        if staging is not None:
            staging.unlink(missing_ok=True)
        raise
    return {"indexed_utterances": dict(counts), "excluded": dict(excluded),
            "speakers": dict(Counter(speakers.values())), "manifest": str(output)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", type=Path, default=ROOT / "reports/local/data_inventory.json")
    parser.add_argument("--output", type=Path, default=ROOT / "manifests/olkavs_utterances.jsonl")
    args = parser.parse_args()
    print(json.dumps(index(args.inventory, args.output), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
