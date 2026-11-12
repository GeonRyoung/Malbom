# MalBom AI

브랜치: `dev`는 AI 학습·평가 공통 코드, `ai-experiment`는 이를 기반으로 한 웹 실험 환경이다.

OLKAVS 공개 **AV-model**을 재현한 다음 음소 CTC 인식과 발음 평가를 추가한다.
원본 AV 가중치를 로딩하고 공식 샘플 한 건을 CPU에서 추론했다.
AI-Hub 음성 24문장으로 음소 CTC를 GPU에서 학습하고 별도 화자의 8문장으로 검증했다.
W&B 지표 기록과 Oxford 영상 앞단의 가중치 변환을 확인했다.
음성·영상 24문장으로 CTC 출력층을 CPU에서 8 epoch 학습하고 8문장으로 검증했다.
전체 AV 특징 추출과 GPU CTC 학습 8 epoch를 완료했다. 학습 31,751문장·검증 4,924문장이며,
최적 검증 PER는 4.56%다. 이는 G2P 약한 라벨 기준 음소 인식 결과다.
고정된 모델로 VS2·VS3의 4,379문장·9화자를 GPU에서 평가했고 테스트 PER는 3.77%였다.

설계 기준은 별도 제공된 「음소 기반 발음 평가 학습 파이프라인」이다.
확인한 원본 입력과 남은 조건은 [착수 기록](docs/STARTUP.md)에 정리한다.

**VS Code·Jupyter·W&B 실행 안내:** [DEVELOPMENT.md](docs/DEVELOPMENT.md).
전체 AV 학습 항목은 **MalBom: full AV phone training (GPU + W&B)**다.
필요한 Oxford 가중치와 실행 조건은 [전체 AV 학습 안내](docs/DEVELOPMENT.md#전체-av-학습)에 있다.
기존 **MalBom: phone CTC pilot (GPU)**는 음성 특징 24문장으로 시험 학습한다.
VS Code Python 실행과 터미널을 기본으로 사용한다. 분석 노트북은 선택 사항이다.
사용자 WSL의 RTX 5070 Ti에서 음성 CTC 8 epoch와 W&B 기록을 확인했다.

학습한 모델은 **Terminal → Run Task → MalBom: phoneme test web**으로 시험한다.
브라우저에서 `http://127.0.0.1:8765`를 열고 검증 샘플 또는 새 영상으로 음소열을 확인한다.
음소 비교 칸을 누르면 CTC 정렬로 추정한 구간의 소리와 입 영역 영상을 재생한다.
생략 후보는 앞뒤의 주변 구간을 재생하며 실제 발음 오류 판정은 후속 단계다.
입력 조건과 실행 방법은 [음소 웹 테스트 안내](docs/DEVELOPMENT.md#음소-웹-테스트)에 있다.
`http://127.0.0.1:8765/#upload`에서는 **카메라 켜기 → 녹화 시작 → 녹화 종료**로
최대 20초를 직접 촬영할 수 있다. 녹화 후 입 영역을 지정하고 분석하며 별도 파일은 필요하지 않다.

발음 평가부 입력 특징 추출도 구현했다. `data/assessment_features_pilot`에는 실제 학습 128문장·검증
32문장의 8,080개 음소 이벤트 특징과 검토 후보 64개가 있다. 발음 평가 라벨은 미검수 상태로
비워 두며 평가 손실 마스크는 모두 꺼져 있다. [특징 묶음 안내](docs/DEVELOPMENT.md#발음-평가부-입력-특징).
검수 CSV를 새 특징 묶음에 연결하는 명령도 제공한다. 학습·검증 마스크와 판단 보류 라벨을
구분하며 현재 연결된 검수 정답은 0개다. [라벨 연결 안내](docs/DEVELOPMENT.md#검토-라벨-연결).
같은 웹 서버의 `http://127.0.0.1:8765/review`에서 기존 음성과 입 영상을 재생하고 64개 후보를
직접 검수할 수 있다. 입력은 초안으로 저장되며, 판정과 평가자 ID를 넣고 **검수 완료 저장**을
눌러야 정답 라벨로 연결된다. [검수 화면 사용법](docs/DEVELOPMENT.md#라벨-검수-웹).

발음 평가 분류기와 PyTorch 학습 실행부는 `scripts.train_assessment`로 제공한다.
검수 완료된 이진 라벨만 사용하며, 학습·검증 양쪽에 두 클래스가 없으면 학습과 W&B Run 생성 전에
중단한다. CTC·AV 인코더는 고정하고 평가부만 학습한다. 현재 실제 검수 라벨은 0개이므로
실제 평가부 학습은 아직 수행하지 않았다. 합성 자료로 코드 동작을 검증하는 것과 실제 발음 판정
성능을 구분한다. [일반 WSL 실행·백그라운드 실행 안내](docs/DEVELOPMENT.md#발음-평가부-학습).

현재 개발 순서는 전문가 확보 전까지 수작업 검수와 지도학습 평가부의 실제 학습을 보류하고,
기존 CTC의 음소·정렬 결과에 RAG로 찾은 발음 규칙과 허용 변이를 연결하는 것이다.
이 RAG 경로는 후속 구현 대상이며, 초기 출력은 오류 후보·허용 변이 가능·판단 보류와 근거를
제공하도록 한다. 검수는 RAG 개발의 선행 조건이 아니다.
[전문가 검수 전 진행 순서](docs/DEVELOPMENT.md#전문가-검수-전-진행-순서).

배치 크기 4에서 시험 학습의 1 epoch는 6개 배치다. 한 epoch는 학습 manifest에 포함된
문장 발화를 한 번씩 읽는 양이다. TAR 파일은 여러 녹음과 문장을 담는 보관 단위다.
현재 정면 카메라 A의 후보는 학습 32,409문장, 검증 5,044문장, 테스트 4,479문장이다.
음소 변환과 미디어 검사를 통과한 전체 번들은 학습 31,751문장과 검증 4,924문장이다.

## 현재 제공하는 명령

저장소 루트에서 실행한다. 진단·데이터 목록은 표준 Python으로 실행할 수 있다.
모델 추론을 포함한 전체 테스트는 준비된 `.venv-baseline` 환경을 사용한다.

```bash
python3 -m scripts.verify_upstream
python3 -m scripts.preflight --output reports/local/environment.json
.venv-baseline/bin/python -m unittest discover -s tests -v
```

데이터는 D 드라이브에 보존하며 검사 명령은 TAR를 풀거나 원본을 수정하지 않는다.
아래 명령의 `--root`는 Windows Python에서는 `D:\AIHub\...` 경로로 바꾼다.

```bash
python3 -m scripts.inventory_aihub \
  --root '/mnt/d/AIHub/lipreading/009.립리딩(입모양) 음성인식 데이터' \
  --output reports/local/data_inventory.json \
  --split-output configs/data_split.json
```

TAR 헤더를 읽어 파일명·화자 ID·카메라를 제거한 녹음 ID를 확인한다.
원천 파일 전체를 읽지는 않지만 대용량 파일의 seek 속도에 따라 시간이 걸린다.
파일 내용·디코딩·동기화 검사는 후속 단계다. 파일명에서 추정한 화자 ID는
라벨의 `speaker_info.speaker_ID`와 전체 대조하기 전까지 예비 검사로 취급한다.
누락·다운로드 중 변경·헤더 오류·알 수 없는 파일명·분할 간 ID 중복이 있으면 종료 코드 1이다.

## 데이터 분할

사용자가 정한 규칙은 원래 Training만 학습에 사용하고, Validation 원천 TAR 중
용량이 큰 두 묶음을 검증, 나머지 두 묶음을 테스트로 사용하는 것이다.
2026-11-10 파일 크기 기준:

| 용도 | 원천 자료 | 대응 라벨 | 원래 분할 |
| --- | --- | --- | --- |
| 학습 | TS1~TS12 | TL1~TL12 | Training |
| 검증 | VS1, VS4 | VL1, VL4 | Validation |
| 테스트 | VS2, VS3 | VL2, VL3 | Validation |

TS3도 다운로드 후 추가 헤더 검사를 통과했다. 헤더 통과가 미디어 전체 무결성이나
디코딩·동기화 검증을 대신하지는 않는다.
원래 분할은 `official_split`에 보존한다. 화자 중복이 나오면 해결 후 학습한다.
독립 사용자 성능 검증은 별도로 수집한 미학습 사용자 자료로 진행한다.

첫 예비 검사에서 분할 간 파일명 ID 중복은 없었다. 당시 TS3는 0 bytes였으나
후속 검사에서 86,959,769,600 bytes, MP4 300개·WAV 60개를 확인했다.
현재 받은 Training과 지정된 테스트는 파일명 성별 표기상 F만 포함한다.
검증은 F/M을 포함하지만 현재 테스트로 남성 사용자 성능을 확인할 수는 없다.
상세 수량과 확인 범위는 [착수 기록](docs/STARTUP.md)에 남겼다.

`configs/data_split.json`은 인벤토리 실행 시 현재 크기를 기준으로 다시 생성하므로,
첫 학습 전 다운로드가 완료된 상태에서 확정하고 실험별 사본을 보관한다.
검증으로 임계값을 정하고 테스트 결과를 보고 재조정하지 않는다.

## 원본 코드와 가중치

`third_party/olkavs`는 공식 저장소 커밋
`af2feda3e3ac91ff3fef2454fcee662366ce9f4b`의 텍스트 파일 46개다.
원본 파일은 수정하지 않았다. [lock 파일](third_party/olkavs.lock.json)에 파일별 Git blob ID와
제외한 바이너리·에셋을 기록했다. 샘플 WAV·NPY와 모델 가중치는 이 사본에 포함되지 않는다.
`verify_upstream`은 원본 바이트와의 일치 여부를 검사한다.

공식 가중치: [audio_visual.pt 다운로드](https://drive.google.com/file/d/1K2BiWAFkyIYKJJ5LwBQ5iNdz7KL24rbH/view?usp=drivesdk).
공식 폴더에서 확인한 크기는 494,802,423 bytes다. 사용자가
`checkpoints/audio_visual.pt`에 저장했고 크기 일치 및 로컬 SHA-256을 확인했다.
[파일 목록](configs/checkpoints.json)에 출처·크기·로컬 해시를 기록했다.
공식 제공 해시와의 대조·설정 대응·실제 로딩은 아직 검증하지 않았다.
가중치 확보 후 원래 문자 어휘 크기의 모델을 생성해 다음을 실행한다.

```bash
python -m scripts.check_checkpoint \
  --checkpoint checkpoints/audio_visual.pt \
  --config third_party/olkavs/configs/inference.yaml \
  --output reports/local/checkpoint_audit.json
```

이 명령은 PyTorch와 PyYAML 등 원본 모델의 의존성이 필요하다.
키 누락·추가·shape 불일치를 보고하고 완전히 맞을 때만 `strict=True`로 로딩한다.
`module.` 접두사 제거 등 암묵적인 키 변환은 하지 않는다. 불일치 원인을 먼저 조사한다.
로딩 성공도 추론 재현 성공과 구분한다.

## 모델 실행 환경 준비

공식 Dockerfile은 `pytorch/pytorch:2.2.2-cuda12.1-cudnn8-runtime`을 사용한다.
Python 버전과 나머지 의존성의 정확한 원본 lock은 제공되지 않았다.
[requirements/reproduction.txt](requirements/reproduction.txt)는 재현을 시도하기 위한 후보이며
검증된 환경 lock이 아니다. 시스템 Python 3.14에 바로 설치하지 않고 별도 환경을 사용한다.

네트워크와 GPU를 사용할 수 있는 일반 WSL 터미널에서 설치한다.

```bash
bash scripts/install_baseline.sh
```

Windows 가상환경의 실행 파일은 `.venv-baseline\Scripts\python.exe`다.
CUDA wheel·드라이버 호환과 시스템 FFmpeg는 해당 머신에서 확인한다.
실제 원본 샘플 추론이 성공하면 패키지 목록과 GPU 메모리·처리 시간을 함께 고정한다.

시험 학습 재생성 명령과 결과 파일은 [개발 안내](docs/DEVELOPMENT.md)에 있다.
