# MalBom AI · 한국어 음소 인식

입 주변 영상과 음성 파형으로 한국어 음소를 인식하는 모델을 학습하고, 말봄 웹에서 실행할 ONNX 파일로 변환합니다. 모델이 출력하는 관측값은 음소 ID, 시작·종료 시각, 신뢰도입니다. 이 값을 목표 문장과 비교하는 서비스 코드는 [WAS 분석 모듈](../MalBom-was/app/analysis/)에 있습니다.

## 학습에서 브라우저 추론까지

| 단계 | 처리 방식 | 구현 |
| --- | --- | --- |
| 목표 음소 생성 | AI-Hub 발화의 전사를 g2pk2와 형태소 사전으로 읽기 형태로 바꿉니다. 평가할 때는 사전에 등록한 어절별 허용 발음 중 관측열과 편집 거리가 가장 짧은 형태를 사용합니다. | [라벨 생성](experiments/g2pk2/labels.py) · [허용 발음 비교](experiments/g2pk2/variants.py) |
| 학습 | Oxford 시각 모델이 입 영상을 프레임별 특징으로 변환하고 OLKAVS 인코더가 음성과 결합합니다. 시청각 인코더를 고정해 발화별 특징을 재사용하고, PyTorch로 CTC 출력층만 학습합니다. 출력은 한국어 음소 46개와 CTC blank 1개입니다. | [시각 모델](scripts/visual_frontend.py) · [CTC 미세 조정](experiments/g2pk2/finetune.py) |
| 배포 파일 생성 | 선택한 출력층과 인코더 가중치의 SHA-256을 확인한 뒤 입 영상용 `mouth.onnx`와 음성·영상 특징 결합용 `phones.onnx`를 내보냅니다. `model.json`에는 모델 버전, 음소 ID 순서, 파일 해시를 기록합니다. | [ONNX 내보내기](experiments/g2pk2/export_browser.py) · [배포 모델 명세](../MalBom-web/public/models/olkavs-g2pk2-epoch7-v1/model.json) |
| 제품 추론 | 웹 워커가 ONNX Runtime Web으로 두 모델을 기기에서 실행합니다. 연속된 예측을 합치고 blank를 제거한 뒤, 음소별 구간과 신뢰도를 구합니다. 연습 음성과 입 영상은 기기에서 처리하고 WAS에는 관측 결과를 전달합니다. | [Web 추론 워커](../MalBom-web/src/practice/phoneInference.worker.ts) |

## 모델 평가

화자 단위로 분리한 학습 31,751문장, 검증 4,924문장, 테스트 4,379문장을 사용했습니다. 8회 학습 중 검증 음소 오류율(PER)이 가장 낮은 epoch 7을 웹 모델 `olkavs-g2pk2-epoch7-v1`로 선택했습니다. 같은 테스트셋과 허용 발음 기준에서 기존 출력층의 PER는 **3.88%**, 미세 조정 후에는 **2.80%**였습니다. PER는 자동 생성한 목표 음소열에 대한 삽입·삭제·대치 비율입니다. 아동의 발음 오류를 판별하는 성능은 전문가 라벨로 별도 검증해야 합니다. [학습 설정](experiments/g2pk2/finetune/config.json) · [평가 원본](experiments/g2pk2/finetune/evaluation.json) · [데이터 분할](configs/data_split.json)

## 실행과 모델 파일

아래 명령의 작업 디렉터리는 `MalBom-ai/`입니다. Windows와 Python 3.12 환경에서는 체크포인트 없이 예제 관측값과 목표 문장을 비교할 수 있습니다. 스크립트가 실험용 가상환경을 준비합니다.

```powershell
.\experiments\g2pk2\start.ps1
```

`http://127.0.0.1:8774/`에서 **관측값 예제 실행**을 선택하면 ‘밤’과 ‘반’의 받침 차이를 확인할 수 있습니다. 시험 영상을 로컬 Python 서버에서 분석하는 `-LocalMedia` 모드는 체크포인트가 필요합니다. [실험 환경과 입력 예제](experiments/g2pk2/API_UPGRADE.md)

웹 배포 모델을 다시 만들려면 실험 환경에 `onnx==1.17.0`을 추가하고 `checkpoints/audio_visual.pt`, `checkpoints/oxford_visual_frontend.pt`를 준비합니다. 가중치를 다른 곳에 두면 `MALBOM_TRANSFER`를 해당 `checkpoints/`의 상위 디렉터리로 지정합니다. epoch 7 출력층은 [finetune/best.pt](experiments/g2pk2/finetune/best.pt)에 포함되어 있습니다. [OLKAVS 가중치 출처와 해시](configs/checkpoints.json) · [Oxford 가중치 변환 및 전체 학습 환경](docs/DEVELOPMENT.md#전체-av-학습)

```powershell
.\experiments\g2pk2\.local\venv\Scripts\python.exe -m pip install onnx==1.17.0
.\experiments\g2pk2\.local\venv\Scripts\python.exe experiments/g2pk2/export_browser.py ../MalBom-web/public/models/olkavs-g2pk2-epoch7-v1
```

기존 AV 학습, W&B 지표, 검수 화면과 별도 발음 평가 분류기 실험은 [개발 안내](docs/DEVELOPMENT.md)에 정리되어 있습니다. OLKAVS 소스 사본은 `python -m scripts.verify_upstream`으로 고정 커밋과 대조할 수 있습니다. [OLKAVS 고지](third_party/NOTICE.md) · [Oxford 시각 모델 고지](third_party/oxford_frontend/NOTICE) · [사전 파생 자료의 출처와 이용 조건](experiments/g2pk2/API_UPGRADE.md#2-포함한-결과와-재현-범위)
