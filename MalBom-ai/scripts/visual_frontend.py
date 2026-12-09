"""PyTorch inference implementation of the Oxford Deep Lip Reading frontend.

Architecture and preprocessing follow afourast/deep_lip_reading at
8a391102c22c546373ccdf4bd496825ea3521443. See third_party/oxford_frontend/NOTICE.
The checkpoint converter validates this implementation against TensorFlow ops.
"""

import torch
from torch import nn
from torch.nn import functional as F


PREPROCESSING = {
    "input": "uint8 grayscale mouth crops",
    "resize_input": 160,
    "scale": 1.4,
    "net_input_size": 112,
    "mean": 0.4161,
    "std": 0.1688,
    "resize_method": "tensorflow_v1_bilinear",
    "augmentation": False,
}


def resize_bilinear_tf1(frames, size):
    """Match TF1 resize_images with align_corners=False, half_pixel_centers=False."""
    height, width = frames.shape[-2:]
    y = torch.arange(size, device=frames.device, dtype=frames.dtype) * (height / size)
    x = torch.arange(size, device=frames.device, dtype=frames.dtype) * (width / size)
    y0, x0 = y.long(), x.long()
    y1, x1 = (y0 + 1).clamp(max=height - 1), (x0 + 1).clamp(max=width - 1)
    vertical = torch.lerp(frames.index_select(-2, y0), frames.index_select(-2, y1),
                          (y - y0)[None, None, :, None])
    return torch.lerp(vertical.index_select(-1, x0), vertical.index_select(-1, x1),
                      (x - x0)[None, None, None, :])


def preprocess(frames):
    if frames.ndim != 3 or frames.dtype != torch.uint8 or not len(frames):
        raise ValueError("expected nonempty uint8 [T, H, W] mouth frames")
    frames = frames[:, None].float() / 255.0
    frames = resize_bilinear_tf1(frames, PREPROCESSING["resize_input"])
    scaled = int(PREPROCESSING["resize_input"] * PREPROCESSING["scale"])
    frames = resize_bilinear_tf1(frames, scaled)
    offset = (scaled - PREPROCESSING["resize_input"]) // 2
    frames = frames[:, :, offset:offset + 160, offset:offset + 160]
    crop = (160 - PREPROCESSING["net_input_size"]) // 2
    frames = frames[:, :, crop:160 - crop, crop:160 - crop]
    return (frames - PREPROCESSING["mean"]) / PREPROCESSING["std"]


class ResidualBlock(nn.Module):
    def __init__(self, in_channels, out_channels, first=False):
        super().__init__()
        stride = 2 if in_channels != out_channels else 1
        self.bn1 = None if first else nn.BatchNorm2d(in_channels, eps=1e-3)
        self.conv1 = nn.Conv2d(in_channels, out_channels, 3, stride, 1, bias=False)
        self.bn2 = nn.BatchNorm2d(out_channels, eps=1e-3)
        self.conv2 = nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False)
        self.shortcut = (nn.Conv2d(in_channels, out_channels, 1, stride, bias=False)
                         if stride == 2 else None)

    def forward(self, frames):
        activated = frames if self.bn1 is None else F.relu(self.bn1(frames))
        residual = self.conv2(F.relu(self.bn2(self.conv1(activated))))
        shortcut = frames if self.shortcut is None else self.shortcut(activated)
        return shortcut + residual


class VisualFrontend(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv3d = nn.Conv3d(1, 64, (5, 7, 7), (1, 2, 2), bias=False)
        self.bn3d = nn.BatchNorm3d(64, eps=1e-3)
        blocks = []
        channels = 64
        for stage, output in enumerate((64, 128, 256, 512)):
            blocks.append(ResidualBlock(channels, output, first=stage == 0))
            blocks.append(ResidualBlock(output, output))
            channels = output
        self.blocks = nn.Sequential(*blocks)
        self.final_bn = nn.BatchNorm2d(512, eps=1e-3)

    def forward(self, frames, frame_batch_size=32):
        # Only the first convolution combines adjacent time steps. ResNet runs per frame.
        frames = preprocess(frames)
        video = frames.permute(1, 0, 2, 3)[None]
        stem = F.relu(self.bn3d(self.conv3d(F.pad(video, (3, 3, 3, 3, 2, 2)))))
        stem = F.max_pool3d(F.pad(stem, (1, 1, 1, 1, 0, 0)), (1, 3, 3), (1, 2, 2))
        packed = stem[0].permute(1, 0, 2, 3)
        features = []
        for batch in packed.split(frame_batch_size):
            encoded = F.relu(self.final_bn(self.blocks(batch)))
            features.append(encoded.mean(dim=(-2, -1)))
        return torch.cat(features)


def tensorflow_bindings(model):
    """Yield every trainable and moving-statistic tensor in upstream creation order."""
    yield "conv3d/kernel", "conv3d.weight", (4, 3, 0, 1, 2)
    normalizations = [("bn3d", model.bn3d)]
    convolutions = []
    for index, block in enumerate(model.blocks):
        prefix = f"blocks.{index}"
        if block.bn1 is not None:
            normalizations.append((f"{prefix}.bn1", block.bn1))
        normalizations.append((f"{prefix}.bn2", block.bn2))
        convolutions.extend((f"{prefix}.conv1", f"{prefix}.conv2"))
        if block.shortcut is not None:
            convolutions.append(f"{prefix}.shortcut")
    normalizations.append(("final_bn", model.final_bn))
    for index, (prefix, _) in enumerate(normalizations):
        name = "batch_normalization" + (f"_{index}" if index else "")
        for tf_name, torch_name in (("gamma", "weight"), ("beta", "bias"),
                                    ("moving_mean", "running_mean"),
                                    ("moving_variance", "running_var")):
            yield f"{name}/{tf_name}", f"{prefix}.{torch_name}", None
    for index, prefix in enumerate(convolutions):
        name = "conv2d" + (f"_{index}" if index else "")
        yield f"{name}/kernel", f"{prefix}.weight", (3, 2, 0, 1)
