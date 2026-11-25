"""Paired epoch-7 ablation on the five examples in OLKAVS sample_data/eval.txt.

Pass the directory containing the official sample .wav/.npy pairs and the
browser model directory. Requires the g2pk2 lab environment, onnx and onnxruntime.
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import soundfile as sf
import soxr
from onnx import helper
from rapidfuzz.distance import Levenshtein

from common import AI, ASSETS, digest, read, save
from scripts.phone_metrics import greedy_decode
from variants import nearest

sys.path.insert(0, str(ASSETS / "webtest"))
from server import ExperimentLab


def audio_branch(model_path):
    """Keep the acoustic branch, fusion weights and CTC head of the exact export."""
    model = onnx.load(model_path)
    graph = model.graph
    fusion, = [node for node in graph.node if node.name == "/encoder/Concat_3"]
    visual, acoustic = fusion.input
    if fusion.op_type != "Concat" or visual != "/encoder/Pad_output_0" or "/audio_model/" not in acoustic:
        raise ValueError("Unexpected OLKAVS fusion graph")
    # The two branches each have 256 channels after temporal alignment.
    index = list(graph.node).index(fusion)
    graph.node.insert(index, helper.make_node("Shape", [acoustic], ["acoustic_shape"]))
    graph.node.insert(index + 1, helper.make_node("ConstantOfShape", ["acoustic_shape"], ["silent_visual_branch"]))
    fusion.input[0] = "silent_visual_branch"
    extracted = onnx.utils.Extractor(model).extract_model(["waveform"], ["logits"])
    onnx.checker.check_model(extracted)
    return extracted.SerializeToString()


def read_waveform(path):
    audio, rate = sf.read(path, dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    if rate != 14400:
        mono = soxr.resample(mono, rate, 14400, quality="HQ")
    if not np.isfinite(mono).all() or mono.std() < 1e-6:
        raise ValueError(f"Invalid waveform: {path.name}")
    return (mono - mono.mean()) / mono.std()


def evaluate(samples, model_dir):
    metadata = read(model_dir / "model.json")
    model_path = model_dir / "phones.onnx"
    model_hash = digest(model_path)
    if model_hash != metadata["sha256"]["phones"]:
        raise ValueError("Browser recognizer checksum mismatch")
    lab = ExperimentLab()
    if lab.phones != metadata["phones"] or digest(lab.run_dir / "best.pt") != metadata["sourceHeadSha256"]:
        raise ValueError("Browser model differs from the lab phone inventory or CTC head")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    settings = dict(sess_options=options, providers=["CPUExecutionProvider"])
    sessions = {
        "av": ort.InferenceSession(str(model_path), **settings),
        "audio_branch": ort.InferenceSession(audio_branch(model_path), **settings),
    }
    manifest = AI / "third_party/olkavs/sample_data/eval.txt"
    details = []
    totals = {mode: Counter() for mode in sessions}
    for line in manifest.read_text(encoding="utf-8").splitlines():
        feature_file, wav_file, transcript, _ = line.split("\t")
        feature_path = samples / Path(feature_file).name
        audio_path = samples / Path(wav_file).name
        features = np.load(feature_path, allow_pickle=False)
        waveform = read_waveform(audio_path)
        if features.ndim != 2 or features.shape[1] != 512 or features.dtype != np.float32 or not np.isfinite(features).all():
            raise ValueError(f"Invalid visual features: {feature_path.name}")
        reference = lab.label_text(transcript)
        row = {"id": audio_path.stem, "audio_sha256": digest(audio_path), "features_sha256": digest(feature_path)}
        hypotheses = {}
        for mode, session in sessions.items():
            inputs = {"waveform": waveform}
            if mode == "av":
                inputs["features"] = features
            logits, = session.run(["logits"], inputs)
            if not np.isfinite(logits).all():
                raise ValueError(f"Non-finite {mode} logits")
            prediction = greedy_decode(logits.argmax(axis=-1).tolist())
            hypotheses[mode] = prediction
            target, edits, _, _ = nearest(reference, prediction)
            tally = Counter(op.tag for op in Levenshtein.editops(target, prediction))
            tally.update(reference_phones=len(target), edits=edits)
            totals[mode].update(tally)
            row[mode] = {**tally, "reference": [lab.phones[i] for i in target],
                         "prediction": [lab.phones[i] for i in prediction]}
        row["between_predictions_edits"] = Levenshtein.distance(hypotheses["av"], hypotheses["audio_branch"])
        details.append(row)
    summary = {mode: {**counts, "per": counts["edits"] / counts["reference_phones"]}
               for mode, counts in totals.items()}
    return {
        "model": metadata["version"], "phones_onnx_sha256": model_hash,
        "source_commit": read(AI / "configs/baseline_sample.json")["commit"],
        "samples": len(details), "reference_source": lab.config["label_source"],
        "audio_branch_condition": "Zero visual encoder output at fusion; waveform is the only model input; no retraining.",
        "summary": summary, "details": details,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", required=True, type=Path)
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    result = evaluate(args.samples, args.model_dir)
    save(args.output, result)
    print(json.dumps(result["summary"], indent=2))
