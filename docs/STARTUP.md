# OLKAVS 착수 기록

2026-11-10. 기준은 제공받은 구현 계획서다.

## 원본에서 확인한 사항

- 커밋: `af2feda3e3ac91ff3fef2454fcee662366ce9f4b`.
- 공개 기본 설정은 `architecture: audio_visual`, `loss_fn: hybrid`, `raw_video: false`다.
- 영상 입력은 사전 추출 NPY 특징 `[T_video, 512]`, 배치 입력은 `[B, T_video, 512]`다.
- 음성은 librosa로 mono로 읽고 14,400Hz로 리샘플한다. 평균·표준편차로 정규화하며
  배치 입력은 `[B, 1, N_audio]`다. 설정의 `audio_n_channels: 2`를 실제 모델 채널 수로
  해석하면 안 된다. 실제 음성 앞단은 1채널이다.
- 두 분기 특징을 시간축에서 맞춰 연결한다. `medium` 이전의 특징 차원은 설정상 512,
  이후는 256이다. 실제 텐서 shape는 가중치 로딩·추론 시 확인해야 한다.
- 음성 앞단은 14,400Hz 입력을 약 30Hz로 줄인다. 실제 길이는 각 convolution/pooling의
  정수 길이 계산으로 구해야 하며, 원래 샘플 수를 CTC 출력 길이로 전달하면 안 된다.
- `Conformer_back.forward`는 입력 길이를 인수로 받지만 내부 `self.layers`에는 마스크를
  전달하지 않는다. 가변 길이 배치 학습 전 padding의 영향을 검증하고 필요한 변경을 기록한다.
- 공개 기본 경로는 영상 앞단을 건너뛴다. README는 외부 pretrained visual front-end를
  안내한다. raw 영상 입력을 켜는 것만으로 같은 특징 추출 경로가 재현된다고 가정하지 않는다.
- 원본 추론은 `strict=False`로 체크포인트를 읽는다. 새 검사 도구는 전체 키와 shape를
  대조한 뒤 `strict=True`로 로딩한다.
- 원본 grapheme은 발음 음소가 아니다. 음소 어휘를 확정하기 전에 기존 출력층을 바꾸지 않는다.

근거: [공식 설정](https://github.com/IIP-Sogang/olkavs-avspeech/blob/af2feda3e3ac91ff3fef2454fcee662366ce9f4b/configs/inference.yaml),
[데이터 로더](https://github.com/IIP-Sogang/olkavs-avspeech/blob/af2feda3e3ac91ff3fef2454fcee662366ce9f4b/dataset/dataset.py),
[인코더](https://github.com/IIP-Sogang/olkavs-avspeech/blob/af2feda3e3ac91ff3fef2454fcee662366ce9f4b/avsr/models/encoder.py),
[음성 앞단](https://github.com/IIP-Sogang/olkavs-avspeech/blob/af2feda3e3ac91ff3fef2454fcee662366ce9f4b/avsr/models/resnet/resnet.py),
[원본 추론](https://github.com/IIP-Sogang/olkavs-avspeech/blob/af2feda3e3ac91ff3fef2454fcee662366ce9f4b/inference.py).

## 현재 실행 세션

| 항목 | 확인 결과 |
| --- | --- |
| OS | WSL2 Linux |
| Python | 3.14.4 |
| PyTorch / torchaudio / NumPy | 설치되어 있지 않음 |
| GPU | nvidia-smi: `GPU access blocked by the operating system` |
| FFmpeg / ffprobe | PATH에 없음 |
| 셸의 GitHub 접근 | DNS 조회 실패 |
| 원본 코드 확보 | GitHub 연결 도구로 텍스트 사본 확보, Git blob ID 46개 일치 |
| AV-model 가중치 | 사용자 로컬 파일 확보, 크기·로컬 해시 확인, 로딩 미완료 |
| 원본 샘플 추론 | 미실행 |

GPU 접근 실패는 이 세션에서의 결과이며 실제 PC에 GPU가 없다는 뜻이 아니다.
네트워크·GPU 접근을 우회하거나 전역 Python 환경을 변경하지 않았다.

공식 Drive 폴더의 `audio_visual.pt`는 494,802,423 bytes다.
Drive 연결 도구의 다운로드 최대 크기 268,435,456 bytes를 초과하여 다운로드가 실패했다.
이후 사용자가 로컬 `checkpoints/audio_visual.pt`에 파일을 저장했다.
크기는 공식 파일과 일치하고 로컬 SHA-256은
`55c748cdf41c012ca7d24fe765a714f063d614b1e2fe169e64db2894e438c046`이다.
공식 제공 해시와 대조한 결과는 아니다. 실제 모델 로딩은 PyTorch 설치 후 진행한다.

## 실제 데이터에서 확인한 구조

사용자가 제공한 데이터 루트는 `D:\AIHub\lipreading\009.립리딩(입모양) 음성인식 데이터`다.
현재 `01.데이터/1.Training`, `01.데이터/2.Validation` 아래 원천/라벨링 TAR가 있다.
Training은 TS1~TS12 및 TL1~TL12, Validation은 VS1~VS4 및 VL1~VL4 구성이다.
TS3는 다운로드 중으로 전달받았다.

16개 라벨 TAR 각각의 첫 JSON을 읽어 다음 구조를 확인했다.

- JSON 최상위는 list, 첫 원소에 `dataSet`, `Video_info`, `Audio_info`, `Sentence_info`,
  `speaker_info`, `Bounding_box_info`가 있다.
- `Sentence_info`는 list이며 문장 ID·전사·시작/끝 시각을 갖는다.
- 화자는 `speaker_info.speaker_ID`, 입술 박스는 `Bounding_box_info.Lip_bounding_box`다.
- 확인한 표본의 데이터 버전은 1.0, 원본 영상은 30FPS, 음성 라벨은 48kHz·2채널이다.
  파일 내용을 디코딩해 전체 데이터의 실제 rate와 동기화를 확인한 결과는 아니다.
- VL2/VL3의 경로에는 `noise1`, 다른 표본에는 `소음환경1`이 있다.
  원천/라벨 파일은 디렉터리 문자열 치환에만 의존하지 말고 녹음 식별자로 대응해야 한다.

TAR 헤더 기반 ID 중복 검사는 예비 점검이다. 전체 라벨 메타데이터의 ID 대조,
원천·라벨 대응, 발화 시각·동기화·품질 검사를 통과해야 학습용 manifest로 사용한다.
실험 분할은 원래 분할을 보존하고, 공개 체크포인트의 학습 자료와 겹칠 수 있음을 기록한다.

## 21:00 KST 예비 인벤토리 결과

원천·라벨 TAR 32개에서 헤더 검사를 수행했다. TS3는 당시 0 bytes였으며 `empty file`로
보고됐다. 나머지 31개에서 헤더 오류나 해석하지 못한 녹음 파일명은 발견하지 못했다.
이는 미디어 payload 전체의 무결성·영상 디코딩 성공을 보장하지 않는다.

파일명 ID 기준으로 분할 간 화자·녹음 중복은 없었다.
원천과 라벨의 전체 파일 대응 및 라벨 안의 ID 대조는 별도다.

| 용도 | 묶음 | 라벨에 포함된 화자 ID 수 | 현재 원천에서 확인한 화자 ID 수 | 파일명 성별 표기 |
| --- | --- | --- | --- | --- |
| 학습 | TS/TL1~12 | 60 | 55 (TS3 제외) | F만 확인 |
| 검증 | VS/VL1, 4 | 10 | 10 | F, M |
| 테스트 | VS/VL2, 3 | 9 | 9 | F만 확인 |

이 표는 전체 AI-Hub 자료가 아니라 현재 다운로드한 묶음에 대한 것이다.
사용자 지시에 따른 용량 기준 분할을 유지했다. 현재 테스트만으로 남성 사용자 성능을
검증할 수 없으며, 원래 Training의 남성 자료를 추가로 확보할지도 후속 데이터 계획에서 다룬다.

| Validation 원천 묶음 | 파일 크기 (bytes) | 배정 |
| --- | --- | --- |
| VS1 | 101,841,018,880 | 검증 |
| VS4 | 87,131,146,240 | 검증 |
| VS3 | 81,497,016,320 | 테스트 |
| VS2 | 70,911,047,680 | 테스트 |

원문 보고서는 `reports/local/data_inventory.json`, 재현 환경은
`reports/local/environment.json`, 분할 설정은 `configs/data_split.json`에 저장했다.
개인 로컬 경로를 담은 원문 보고서는 Git 추적에서 제외한다.

후속 갱신: 사용자가 TS3 다운로드 완료를 알린 뒤 해당 TAR만 다시 검사했다.
86,959,769,600 bytes, MP4 300개·WAV 60개이며 헤더 오류는 없었다.
현재 학습 원천에서 확인한 화자 ID도 60개다. 보고서에 TS3 갱신 시각을 별도로 기록했다.
원천 미디어 전체 내용·동기화는 여전히 검사 전이다.

초기 설치 시도에서 DNS 조회가 실패했다. 이후 사용자 WSL에서 PyTorch 2.7.1+cu128을
설치했고 RTX 5070 Ti의 CUDA 연산이 통과했다. 새 환경에서도 원본 가중치의 2,184개 키가
일치했다. 공식 샘플 038의 CPU 출력은 `어 그래요 `였고 양끝 공백을 제거하면 전사와 일치한다.
VS Code 실행과 W&B 연결 절차는 [DEVELOPMENT.md](DEVELOPMENT.md)에 정리했다.

## 2026-11-11 음소 CTC 시험

정면 라벨에서 학습 32,409문장, 검증 5,044문장, 테스트 4,479문장을 집계했다.
라벨 화자 ID를 확인했고 분할 간 중복은 0건이었다. TS1 학습 24문장과 VS1·VS4 검증
8문장을 잘라 KoG2P 약한 라벨을 만들었다. 고정된 원본 음성 인코더의 256차원 특징으로
CTC 출력층을 CPU에서 8 epoch 학습했다. 검증 CTC 손실은 5.8028에서 2.3849,
검증 PER는 81.48%에서 62.39%로 변했다. 지표와 가중치는 `reports/local/phone_ctc_cpu_pilot`에 있다.

정면 라벨의 입술 좌표를 위·왼쪽·아래·오른쪽 순으로 적용했다. TS1과 VS4에서 원본 영상과
크롭을 확인했고, 시험 폴더의 입술 영상은 수정한 좌표로 저장했다.
다음 단계는 별도 영상 앞단으로 같은 문장의 영상 특징을 생성하고 AV 결합 학습을 검증하는 일이다.

현 단계에서 예시 음소 ID·자동 전사를 전문가 검수 정답으로 만들거나,
편집 거리 차이를 사용자 발음 오류 판정으로 노출하지 않는다.
