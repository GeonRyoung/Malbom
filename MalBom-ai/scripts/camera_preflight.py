"""List the exact assets needed for camera inference; no torch import or downloads."""
import argparse
import importlib.util
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RUN = 'reports/local/phone_ctc_20261111T092359542177Z'


def required_files(run=DEFAULT_RUN):
    return [f'{run}/{name}' for name in ('best.pt', 'config.json', 'summary.json')] + [
        'checkpoints/audio_visual.pt', 'checkpoints/oxford_visual_frontend.pt',
        'data/phone_av_full/meta.json', 'data/phone_av_full/manifest.jsonl',
        'data/phone_av_features_full/meta.json',
        'data/tools/KoG2P/g2p.py', 'data/tools/KoG2P/rulebook.txt',
    ]


def inspect(root=ROOT, run=DEFAULT_RUN):
    missing = [name for name in required_files(run) if not (root / name).is_file()]
    modules = ('torch', 'numpy', 'cv2', 'soundfile', 'soxr', 'yaml')
    dependencies = [name for name in modules if importlib.util.find_spec(name) is None]
    return {'files_present': not missing, 'missing_files': missing,
            'missing_modules': dependencies, 'ffmpeg': bool(shutil.which('ffmpeg')),
            'note': 'File presence is not an inference test. Runtime verifies checkpoint compatibility. '
                    'Direct camera capture provides separate WAV; FFmpeg is needed for embedded audio uploads.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-dir', default=DEFAULT_RUN)
    args = parser.parse_args()
    report = inspect(run=args.run_dir)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(0 if report['files_present'] and not report['missing_modules'] else 1)
