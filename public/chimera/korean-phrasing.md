# Korean speech controls

Speak's **Korean phrasing** switch enables a text-conditioned word-final vowel duration
predictor, consonant timing contrasts, conservative connective pauses and a phrase-final
pitch/release contour. The same planner is available through Rust's
`phonetics::korean_speech::plan` and the WASM facade's `planKoreanSpeech`.
The model predicts control values; CHIMERA's physical airway still generates every sample.
There is no Python server, GPU, morphological analyzer or remote inference at playback time.

The switch affects Hangul-only speech. English, mixed-language input, IPA and singing keep
their existing paths. Inputs above 128 words use ordinary planning. Turning the switch off
compares with this branch's ordinary Korean planner, **not** the published website, which
does not currently have this Korean front end. Five original Korean examples are in Speak's
Examples menu. The original English examples and default are retained.

## Model and controls

The embedded duration model has 93,729 float32 parameters (374,936 bytes including header).
UTF-8 FNV-1a hashed character 1/2/3-grams use 2,048 buckets and 32-dimensional embeddings.
Five position features feed a bidirectional, single-layer GRU with 48 units per direction.
A 32-unit GELU head predicts log relative vowel duration. Rust evaluates it in float64
through the engine's deterministic math helpers, on the planning thread only.

Targets are the final aligned vowel of each written word divided by the utterance's median
aligned vowel duration, clipped to 0.5–3.0 before taking logs. Vowels outside 25–400 ms are
excluded; missing targets are masked. Repeated training texts are aggregated in log space.
The model may lengthen an existing final vowel by at most 80 ms, capped at 350 ms; it never
shortens it. These are aligned-duration proxies, not manually annotated prosodic boundaries.

The additional controls are deliberately separate from the model:

- ㅅ/ㅆ receive 95/135 ms and different voiceless release timing; ㄲ/ㅋ receive 125/90 ms.
- Connective surface words with reliable final Kiwi `EC` tags in optimization texts, plus
  conservative productive endings, can introduce 100 ms pauses with minimum context.
  Explicit punctuation resets this decision and retains its existing pause.
- Statements end with a gentle three-vowel descent to −2 semitones; question rise is retained.
  Final breath release is lengthened. These are heuristics, not learned natural intonation.

Changing timing does not establish a correct sibilant place of articulation. The reported
th-like ㅅ/ㅆ timbre and mechanical naturalness remain open problems. Experimental teeth-noise
filters and learned pitch blending are not part of this profile.

## Data, provenance and upstream policy

Duration weights and connective membership were derived from the **Zeroth-Korean** corpus,
by Lucas Jo (Atlas Guide Inc.) and Wonkyum Lee (Gridspace Inc.). The official
[OpenSLR notice](https://www.openslr.org/resources/40/about.html) identifies the corpus as
**CC BY 4.0**. Training modifies the data into statistical duration controls and word
membership; no recordings, complete corpus transcripts or reference-audio playback are shipped.
Retain this attribution and the adjacent `korean-duration.provenance.json` with the artifacts.
This notice does **not** assert that corpus-derived artifacts are automatically MIT licensed.
Upstream's prohibition on copyrighted derivatives requires a maintainer policy decision before
these artifacts can be accepted. The rule fixes and segment labels can be reviewed separately.

The existing split has 14,773 optimization recordings (2,441 unique texts), 522 calibration
recordings and 834 development recordings. Development speakers and normalized texts are
disjoint from optimization/calibration. Checkpoint selection used calibration only (epoch 10
of 80, seed 20261120). The development set has been inspected across many experiments and
must not be described as an untouched final test. Source-file and artifact hashes are in the
provenance JSON. Keep corpus inputs and experiment outputs outside git.

## Reproduction

Training uses Python 3.11, NumPy, PyTorch 2.6.0 with CUDA 12.4; connective generation uses
Kiwi 0.24.1. Install these in a separate training environment. Inference has no such dependencies.
Start with a local Zeroth manifest and MFA word/phone TextGrids; the extraction tool documents
their schema. Reuse the frozen split and ordering when comparing checkpoints. GPU training
can vary numerically by device/library; the embedded weight hash identifies the shipped model.

```sh
python tools/ko/prepare_duration.py --data /data/zeroth --manifest /data/manifest.json \
  --split /data/split.json --out out/ko/features.jsonl
python tools/ko/train_duration.py --features out/ko/features.jsonl \
  --split /data/split.json --out out/ko/trained
python tools/ko/export_connectives.py --features out/ko/features.jsonl \
  --split /data/split.json --out out/ko/korean-connectives.txt
```

The training script exports the `KODUR001` binary, tensor layout, checkpoint and selection
history. Copy verified exports into `crates/chimera/src/phonetics/data/` and regenerate
provenance only after running the same evaluation. Prepared features used for this release
were restricted to the earlier validated alignment/pitch extraction set; simply including
every available alignment may change the training set. The original local feature/split hashes
are recorded; their corpus text is intentionally not distributed with the code.

`cargo test -p chimera --test korean_profile` checks fallback, timing, punctuation and an
independent PyTorch CPU oracle on invented phrases. `bun run test` rebuilds WASM before the
web tests. `cargo run --release -p chimera-cli --example portable_korean -- cases.json out/ko/listening`
renders `{id,text}` cases with the shared planner at 48 kHz / 112 Hz male voice. The example
is an evaluation renderer; ordinary CLI rendering remains available as the baseline.
Use the same recognition judge, normalization, per-utterance error cap, texts and voice for
before/after CER. Recognition error is not a naturalness or native-listener score.
