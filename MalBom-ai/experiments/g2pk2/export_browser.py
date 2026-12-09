"""Export the verified epoch-7 recognizer for local ONNX Runtime Web (opset 17).

Run with the lab environment plus onnx==1.17.0:
python experiments/g2pk2/export_browser.py ../MalBom-web/public/models/olkavs-g2pk2-epoch7-v1
"""
import argparse
import json
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

from common import ASSETS, AI, TRANSFER, digest, read
from scripts.check_checkpoint import load_original_checkpoint
from scripts.visual_frontend import VisualFrontend, preprocess


class MouthFeatures(nn.Module):
    """The browser batches frames with a two-frame halo for the temporal convolution."""
    def __init__(self, visual):
        super().__init__()
        self.visual = visual

    def forward(self, frames):
        net = self.visual
        x = preprocess(frames).permute(1, 0, 2, 3)[None]
        x = F.relu(net.bn3d(net.conv3d(F.pad(x, (3, 3, 3, 3, 2, 2)))))
        x = F.max_pool3d(F.pad(x, (1, 1, 1, 1, 0, 0)), (1, 3, 3), (1, 2, 2))
        x = x[0].permute(1, 0, 2, 3)
        return F.relu(net.final_bn(net.blocks(x))).mean(dim=(-2, -1))


class PhoneScores(nn.Module):
    def __init__(self, model, head):
        super().__init__()
        self.encoder = model.encoder
        self.medium = model.medium
        self.head = head

    def forward(self, features, waveform):
        # Both conformer backends process one unpadded utterance and ignore lengths.
        encoded = self.encoder(features[None], None, waveform[None, None], None)
        return self.head(self.medium(encoded))[0]


def export(output):
    torch.set_num_threads(3)
    head_dir = ASSETS / "finetune"
    cfg = read(head_dir / "config.json")
    evaluation = read(head_dir / "evaluation.json")
    visual_path = TRANSFER / "checkpoints/oxford_visual_frontend.pt"
    model, _, _, audit = load_original_checkpoint(
        TRANSFER / "checkpoints/audio_visual.pt", AI / "third_party/olkavs/configs/inference.yaml")
    if (not audit["checkpoint_loaded"] or audit["checkpoint_sha256"] != cfg["features"]["checkpoint_sha256"]
            or audit["config_sha256"] != cfg["features"]["config_sha256"]
            or digest(visual_path) != cfg["features"]["visual_features"]["checkpoint_sha256"]
            or digest(head_dir / "best.pt") != evaluation["best_sha256"] or evaluation["selected_epoch"] != 7):
        raise ValueError("Checkpoints differ from the epoch-7 model")
    visual = VisualFrontend()
    visual.load_state_dict(torch.load(visual_path, weights_only=True, map_location="cpu")["state_dict"])
    head = nn.Sequential(nn.LayerNorm(256), nn.Linear(256, len(cfg["phones"])))
    head.load_state_dict(torch.load(head_dir / "best.pt", weights_only=True, map_location="cpu")["state_dict"])
    # The traced interpolation has tensor weights. ONNX has no Lerp operator.
    torch.onnx.register_custom_op_symbolic("aten::lerp", lambda g, a, b, w:
        g.op("Add", a, g.op("Mul", g.op("Sub", b, a), w)), 17)
    output.mkdir(parents=True, exist_ok=True)
    for name, net, inputs, names, result in [
        ("mouth", MouthFeatures(visual), (torch.zeros(6, 96, 96, dtype=torch.uint8),), ["frames"], "features"),
        ("phones", PhoneScores(model, head), (torch.zeros(30, 512), torch.randn(14400)), ["features", "waveform"], "logits"),
    ]:
        path = output / (name + ".onnx")
        torch.onnx.export(net.eval(), inputs, path, input_names=names, output_names=[result],
                          dynamic_axes={key: {0: key + "_length"} for key in [*names, result]},
                          opset_version=17, dynamo=False)
        print(name, path.stat().st_size, flush=True)
    (output / "model.json").write_text(json.dumps({
        "version": "olkavs-g2pk2-epoch7-v1", "phones": cfg["phones"],
        "sourceHeadSha256": evaluation["best_sha256"],
        "sha256": {n: digest(output / (n + ".onnx")) for n in ("mouth", "phones")},
    }, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    export(parser.parse_args().output)
