"""Convert the official Oxford TensorFlow frontend and verify its PyTorch output."""

import argparse
import json
import os
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

import numpy as np
import torch

from scripts.check_checkpoint import sha256
from scripts.verify_upstream import ROOT
from scripts.visual_frontend import PREPROCESSING, VisualFrontend, preprocess, tensorflow_bindings

SOURCE_COMMIT = "8a391102c22c546373ccdf4bd496825ea3521443"
SOURCE_URL = "https://www.robots.ox.ac.uk/~vgg/research/deep_lip_reading/models/lrs2_lip_model.zip"


def tensorflow_reference(tf, frames, tensors):
    """Evaluate the upstream inference operations with checkpoint arrays in NHWC order."""
    video = tf.convert_to_tensor(frames[..., None], dtype=tf.float32) / 255.0
    video = tf.compat.v1.image.resize_bilinear(video, [160, 160], align_corners=False)
    video = tf.compat.v1.image.resize_bilinear(video, [224, 224], align_corners=False)
    video = video[:, 32:192, 32:192]
    video = video[:, 24:136, 24:136]
    video = (video - PREPROCESSING["mean"]) / PREPROCESSING["std"]
    normalized = video.numpy()
    conv_index, bn_index = 0, 0

    def normalize(value):
        nonlocal bn_index
        name = "batch_normalization" + (f"_{bn_index}" if bn_index else "")
        bn_index += 1
        return tf.nn.relu(tf.nn.batch_normalization(
            value, tensors[f"{name}/moving_mean"], tensors[f"{name}/moving_variance"],
            tensors[f"{name}/beta"], tensors[f"{name}/gamma"], 1e-3,
        ))

    def convolution(value, stride=1):
        nonlocal conv_index
        name = "conv2d" + (f"_{conv_index}" if conv_index else "")
        conv_index += 1
        kernel = tensors[f"{name}/kernel"]
        if stride == 2 and kernel.shape[0] == 3:
            value = tf.pad(value, [[0, 0], [1, 1], [1, 1], [0, 0]])
            return tf.nn.conv2d(value, kernel, strides=[1, 2, 2, 1], padding="VALID")
        return tf.nn.conv2d(value, kernel, strides=[1, stride, stride, 1],
                            padding="SAME" if kernel.shape[0] == 3 else "VALID")

    video = tf.pad(video[None], [[0, 0], [2, 2], [3, 3], [3, 3], [0, 0]])
    video = tf.nn.conv3d(video, tensors["conv3d/kernel"], [1, 1, 2, 2, 1], "VALID")
    video = normalize(video)
    video = tf.pad(video, [[0, 0], [0, 0], [1, 1], [1, 1], [0, 0]])
    video = tf.nn.max_pool3d(video, [1, 1, 3, 3, 1], [1, 1, 2, 2, 1], "VALID")[0]
    for stage in range(4):
        for block in range(2):
            first = stage == 0 and block == 0
            downsample = stage > 0 and block == 0
            activated = video if first else normalize(video)
            residual = convolution(activated, stride=2 if downsample else 1)
            residual = convolution(normalize(residual))
            shortcut = convolution(activated, stride=2) if downsample else video
            video = shortcut + residual
    return normalized, tf.reduce_mean(normalize(video), axis=[1, 2]).numpy()


def convert(args):
    if args.threads < 1:
        raise ValueError("threads must be positive")
    if args.output.exists():
        raise FileExistsError(f"converted frontend already exists: {args.output}")
    if not args.archive.is_file():
        raise FileNotFoundError(f"Download {SOURCE_URL} to {args.archive}")
    os.environ.setdefault("CUDA_VISIBLE_DEVICES", "")
    os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
    os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")
    try:
        import tensorflow as tf
    except ImportError as error:
        raise RuntimeError(
            "Run bash scripts/install_visual_conversion.sh, then use "
            ".venv-visual-conversion/bin/python -m scripts.convert_visual_frontend"
        ) from error
    tf.config.set_visible_devices([], "GPU")
    tf.config.threading.set_intra_op_parallelism_threads(args.threads)
    tf.config.threading.set_inter_op_parallelism_threads(1)
    torch.set_num_threads(args.threads)
    model = VisualFrontend().eval()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".oxford-conversion-") as temp:
        directory = Path(temp)
        with zipfile.ZipFile(args.archive) as archive:
            indices = [name for name in archive.namelist() if name.endswith(".index")]
            if len(indices) != 1:
                raise ValueError(f"expected one TensorFlow checkpoint index, found {indices}")
            prefix_name = indices[0][:-len(".index")]
            members = [name for name in archive.namelist()
                       if name == indices[0] or name.startswith(prefix_name + ".data-")]
            if len(members) < 2:
                raise ValueError("TensorFlow checkpoint data shard is missing")
            for name in members:
                path = PurePosixPath(name)
                if path.is_absolute() or ".." in path.parts:
                    raise ValueError(f"invalid ZIP member: {name}")
                archive.extract(name, directory)
        reader = tf.train.load_checkpoint(str(directory / prefix_name))
        prefix = "visual_frontend/"
        tensors = {name[len(prefix):]: reader.get_tensor(name)
                   for name in reader.get_variable_to_shape_map()
                   if name.startswith(prefix) and "/Adam" not in name}
        state = model.state_dict()
        bindings = list(tensorflow_bindings(model))
        expected = {tf_name for tf_name, _, _ in bindings}
        if set(tensors) != expected:
            raise ValueError(f"frontend tensor mismatch: missing={sorted(expected - tensors.keys())}, "
                             f"unexpected={sorted(tensors.keys() - expected)}")
        for tf_name, torch_name, transpose in bindings:
            array = tensors[tf_name]
            if transpose:
                array = array.transpose(transpose)
            if (array.shape != tuple(state[torch_name].shape) or array.dtype != np.float32
                    or not np.isfinite(array).all()):
                raise ValueError(f"invalid checkpoint tensor: {tf_name}, shape={array.shape}")
            state[torch_name] = torch.from_numpy(array.copy())
        model.load_state_dict(state, strict=True)
        if args.mouth:
            frames = np.load(args.mouth, allow_pickle=False)[:5]
        else:
            frames = np.random.default_rng(2207).integers(0, 256, (5, 96, 96), dtype=np.uint8)
        normalized_tf, reference = tensorflow_reference(tf, frames, tensors)
        with torch.inference_mode():
            normalized_torch = preprocess(torch.from_numpy(frames)).permute(0, 2, 3, 1).numpy()
            actual = model(torch.from_numpy(frames)).numpy()
        if not np.isfinite(reference).all() or not np.isfinite(actual).all():
            raise ValueError("non-finite frontend output during numerical comparison")
        np.testing.assert_allclose(normalized_torch, normalized_tf, atol=2e-6, rtol=2e-6)
        np.testing.assert_allclose(actual, reference, atol=2e-4, rtol=2e-3)
        report = {
            "format": "oxford_visual_frontend_v1",
            "source_repository": "https://github.com/afourast/deep_lip_reading",
            "source_commit": SOURCE_COMMIT,
            "source_archive_url": SOURCE_URL,
            "source_archive_sha256": sha256(args.archive),
            "checkpoint_prefix": prefix_name,
            "mapped_tensors": len(bindings),
            "preprocessing": PREPROCESSING,
            "tensorflow_version": tf.__version__,
            "parity_passed": True,
            "parity_frames": len(frames),
            "parity_max_abs_error": float(np.abs(actual - reference).max()),
            "output_dim": 512,
        }
        temporary = directory / "frontend.pt"
        torch.save({"state_dict": model.state_dict(), "meta": report}, temporary)
        temporary.rename(args.output)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / "checkpoints/lrs2_lip_model.zip")
    parser.add_argument("--output", type=Path, default=ROOT / "checkpoints/oxford_visual_frontend.pt")
    parser.add_argument("--mouth", type=Path, help="real uint8 mouth crop for the parity check")
    parser.add_argument("--threads", type=int, default=4)
    print(json.dumps(convert(parser.parse_args()), indent=2))


if __name__ == "__main__":
    main()
