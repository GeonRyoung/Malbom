# VS Code, Jupyter, W&B 실행 안내

현재 `dev` 브랜치는 데이터 준비, 고정 모델 추론·정렬, CTC 학습·평가와 발음 평가부 준비를 제공한다.
웹 서버·녹화·업로드·재생·검수 화면은 `ai-experiment` 브랜치에서 제공한다.
공통 추론·정렬 모듈은 `scripts.phone_recognition`이며 웹 서버에 의존하지 않는다.

이 실행 구성은 WSL용이다. VS Code에서 `Malbom-ai` 폴더를 WSL로 연 뒤
`Malbom-ai.code-workspace`를 연다. Python·Python Debugger·Jupyter 확장 추천을 추가했다.
Windows의 Python과 WSL의 가상환경을 섞어 사용하지 않는다.

## 환경 설치

VS Code의 **Terminal → Run Task → MalBom: install PyTorch + Jupyter + W&B**를 실행한다.
같은 명령을 일반 WSL 터미널에서 실행할 수도 있다.

```bash
cd /mnt/c/Users/user/Desktop/Malbom/Malbom-ai
bash scripts/install_baseline.sh
```

스크립트는 `.venv-baseline`에 Python 3.10, PyTorch/torchaudio 2.7.1, 원본 의존성,
Jupyter Lab·ipykernel·W&B·matplotlib를 설치한다. 기본 CUDA wheel은 12.8이다.
기존 2.2.2 CUDA 커널은 RTX 5070 Ti에서 실패했고, 사용자 WSL에서 2.7.1 CUDA 연산이 통과했다.
GPU가 없는 머신에서 CPU 로딩만 확인하려면 `bash scripts/install_baseline.sh --cpu`를 사용한다.
설치 조합은 [PyTorch 공식 이전 버전 설치 명령](https://pytorch.org/get-started/previous-versions/#v271)에 근거한다.

설치 후 `check_runtime`이 실제 CPU 연산·NumPy 연결·가능한 GPU 연산을 검사한다.
`reports/local/runtime.json`의 `cuda_operation_passed`가 false이면 GPU 학습 준비 완료가 아니다.
패키지 freeze, 환경 보고서, 가중치 검사 결과도 `reports/local/`에 저장한다.
실제 샘플 추론까지 성공하기 전에는 재현 환경이 확정됐다고 보고하지 않는다.

사용자가 일반 WSL 터미널에서 설치를 완료했다. 초기 제한 세션에서는 CUDA 장치가 노출되지 않아
공식 샘플 추론과 음소 CTC 시험을 CPU에서 검증했다. 2026-11-12 점검에서는 샌드박스 밖 실행
승인 후 같은 `.venv-baseline`의 RTX 5070 Ti CUDA 연산과 W&B 인증·기존 Run 조회가 통과했다.
이 연결 점검은 새 평가부 학습이나 평가부 지표의 클라우드 업로드 검증과 구분한다.

## VS Code와 노트북

설치 후 **Python: Select Interpreter**에서 `.venv-baseline/bin/python`을 선택한다.
**Run and Debug → MalBom: phone CTC pilot (GPU) → F5**로 실제 학습을 시작한다.
일반 VS Code Python 실행으로 진행한다. 결과는 `reports/local/phone_ctc_<시각>/`에 저장된다.
공식 AV 샘플 인식은 **MalBom: original AV sample inference (GPU)**에서 실행한다.

노트북 분석이 필요할 때는
`notebooks/01_setup_and_data.ipynb`를 열고 **Select Kernel**에서
**MalBom OLKAVS (Python 3.10)** 또는 같은 가상환경을 선택한다.
환경, TAR 크기·상태, 분할별 화자 수와 성별 파일 분포, 실제 학습 로그를 확인할 수 있다.
노트북 셀 출력과 그래프는 실행 전에는 비어 있다.

F5 실행 목록에는 시험 학습, 원본 샘플 추론, 환경 진단, 가중치 검사와 W&B 준비 지표 전송이 있다.
`Run Task`에서도 **MalBom: phone CTC pilot (GPU)**를 실행할 수 있다.

참고: [VS Code Python 환경](https://code.visualstudio.com/docs/python/environments),
[Jupyter 노트북 사용](https://code.visualstudio.com/docs/datascience/jupyter-notebooks).

## W&B 로그인과 연결 확인

기본 프로젝트 이름은 `malbom-phoneme`이다. 프로젝트·팀을 지정하려면 `.env.example`을
`.env`로 복사해 `WANDB_PROJECT`, `WANDB_ENTITY`를 설정한다. 비우면 로그인한 계정을 사용한다.
처음 한 번 **MalBom: W&B login** 작업을 실행하거나 아래 명령으로 로그인한다.

```bash
.venv-baseline/bin/python -m wandb login
.venv-baseline/bin/python -m scripts.report_preflight
```

실제 준비 상태·기존 인벤토리 통계로 `preflight` run을 생성한다.
W&B run URL은 `reports/local/wandb_preflight.json`에 기록한다. 학습 손실이나 PER를
이 run에 가짜로 넣지 않는다. 로그인과 전송을 성공시키기 전에는 클라우드 연결 완료가 아니다.
`--mode offline`은 명시적인 로컬 기록 모드이며 클라우드 연결로 표시하지 않는다.
기존 인벤토리의 검사 시각도 기록하므로 최근 다운로드 상태로 갱신 후 전송한다.

## 학습 지표 기록기

로그인 후 F5에서 **MalBom: phone CTC pilot (GPU + W&B)**를 선택하면
`scripts.train_phone_ctc`가 실제 측정값을 W&B에 기록한다.
사용자 GPU에서 전체 AV 실행 8 epoch를 완료했고 W&B 실행 ID는 `ie1a4ece`다.
로컬 SDK 기록에는 1~8 epoch의 검증 지표가 모두 남아 있다.

| 기록 | 단위/내용 |
| --- | --- |
| train/ctc_loss, learning_rate | 기본 10 optimizer update마다, 그리고 매 epoch의 마지막 배치 |
| train/epoch_ctc_loss, epoch_seconds | 매 epoch의 전체 학습 평균 손실과 학습 루프 소요 시간 |
| train/gradient_norm, examples_per_sec, gpu_memory_* | 학습 루프가 실제 측정한 값 전달 |
| validation/ctc_loss, per | 매 epoch 전체 검증 후 |
| validation/blank_ratio, mean_prediction_length | 실제 출력 길이로 padding 제외 |
| validation/substitutions, deletions, insertions | 참조 음소열 대비 인식 차이 |
| analysis/speakers | 화자별 PER·표본 수·음소 수 테이블 |
| analysis/phone_confusions | 정답/관측 음소 ID 혼동과 생략·삽입 테이블 |
| W&B system metrics | SDK와 머신에서 수집 가능한 CPU/GPU 사용량 |

PER는 0~1 기준 비율이며 삽입이 많으면 1을 넘을 수 있다. 0.1은 10%다.
전체 PER는 문장별 PER의 단순 평균이 아니라 전체 편집 오류 수 / 전체 참조 음소 수다.
현재 G2P 약한 라벨에 대한 PER는 전문가가 확인한 발음 오류 검출 정확도가 아니다.

실행 디렉터리의 `metrics.jsonl`에는 배치 및 epoch 지표가 남는다.
`best.pt`는 검증 PER가 가장 낮았던 CTC 출력층이고 `last.pt`는 마지막 epoch의 출력층이다.
`best_validation.json`에는 해당 epoch의 화자별 PER와 음소 혼동을 기록한다.
배치 학습 지표는 optimizer update 수를, 에폭 평균 학습 지표와 검증 지표는 `trainer/epoch`를 x축으로 사용한다.
[W&B 공식 로그 축 설정](https://docs.wandb.ai/models/track/log/customize-logging-axes)을 따른다.

2026-11-11 첫 전체 AV 실행은 8 epoch, 7,944 update를 완료했다. 학습 31,751문장·검증
4,924문장이며 최적 검증 PER는 8 epoch의 4.5611%였다. 초기 기록기에서 W&B 전송이 빠졌던
에폭 평균 학습 손실·시간은 **Terminal → Run Task → MalBom: sync completed AV epoch metrics to W&B**로
같은 Run `ie1a4ece`에 추가한다. 이 작업은 저장된 실제 지표만 보내며 모델을 다시 학습하지 않는다.
성공 후 `epoch_metric_sync.json`을 남기고 같은 작업을 다시 실행하면 추가 전송을 생략한다.
다른 완료 실행은 `scripts.sync_epoch_metrics --run-dir <실행폴더> --run-path <entity/project/run_id>`로 지정한다.

## 발음 평가부 입력 특징

`scripts.prepare_assessment_features`는 저장된 AV 특징과 고정된 CTC 출력층으로 음소 이벤트별
입력 특징을 만든다. 추가 인코더 추론·모델 학습·웹 조작은 수행하지 않는다.
학습과 검증 분할을 그대로 사용하며 최종 테스트 자료는 준비 대상에 포함하지 않는다.
현재 생성한 시험 묶음은 `data/assessment_features_pilot`의 학습 128문장·검증 32문장이다.
학습 60화자·검증 10화자가 포함되며, 8,080개 이벤트 중 관측 음소가 있는 것은 8,018개다.
생략 후보 62개와 삽입 후보 37개는 각각 관측·목표가 없다는 마스크를 가진다.

```bash
.venv-baseline/bin/python -u -m scripts.prepare_assessment_features \
  --device cpu --train-limit 128 --validation-limit 32 \
  --output data/assessment_features_new_pilot
```

기존 출력 경로는 덮어쓰지 않는다. 다른 묶음을 만들 때 새 출력 경로를 지정한다.
전체 자료가 필요하면 `--train-limit 0 --validation-limit 0`을 사용한다.

| 파일/배열 | 내용 |
| --- | --- |
| meta.json | 원본 특징·고정 가중치 해시, 배열 정의, 선택 문장·화자 수 |
| utterances.jsonl | 문장별 분할·음성·입 영상·특징 파일 연결 |
| events.jsonl | 목표/인식 음소와 인덱스, 추정 시각, 재생 구간, 확인 필요 사유 |
| features/<문장 ID>.npz | 이벤트별 숫자 배열, object/pickle 없음 |
| observed_mean / observed_std | 관측 음소가 활성화된 CTC 프레임의 256차원 평균·모집단 표준편차 |
| context_mean / context_std | 주변 재생 구간의 256차원 평균·모집단 표준편차 |
| scalars | 길이·프레임 수·목표/인식/경쟁 음소 점수·마진·blank 출력 비중·정렬 점수 차이 |
| target_ids / predicted_ids / competitor_ids | 기존 CTC 음소 ID, 해당 음소가 없으면 -1과 별도 마스크 |
| observed_mask / target_mask / score_mask | 관측 특징·목표·관측 구간 점수의 유무 |
| assessment_targets / assessment_loss_mask | 미검수 상태는 -100 / false |
| review_queue.csv | 분할·후보 유형·화자를 분산해 고른 64개 검토 항목과 빈 라벨 칸 |

`operation_ids`의 match/substitution/deletion/insertion은 인식 음소열의 편집 연산이다.
이를 acceptable/needs_practice 정답으로 복사하지 않는다. 현 묶음의 평가 정답은 전부 비어 있으며
`assessment_training_ready=false`, 평가 손실에 포함되는 이벤트 수는 0이다.
CSV를 작성해도 자동으로 학습하거나 NPZ 라벨을 바꾸지 않는다. 아래 라벨 연결 명령으로
검수된 내용을 새 특징 묶음에 반영한다.

검토자는 `assessment_label`에 acceptable / needs_practice / unassessable 중 하나를 지정하고
`annotator_id`, `reviewed`와 필요시 `reviewed_start_sec`·`reviewed_end_sec`를 기록한다.
관측이 불명확한 구간을 자동 정상 처리하지 않으며 unassessable은 이진 평가 손실에서 제외한다.
모델의 `proposed_*` 시각은 제안값이고, 사람이 확인한 경계와 구분한다.
학습·검증 용도는 라벨 검토 후에도 유지한다.

현재 특징은 문맥을 포함하는 고정 OLKAVS AV 표현이다. CTC 활성 프레임만으로 실제 음소 전체 길이를
확정하지 않으며, 주변 구간에는 이웃 음소가 섞일 수 있다. 생략의 관측 벡터·시각은 만들지 않고
관측 마스크를 끈 채 주변 구간 특징만 보관한다. -1 ID는 임베딩 조회 전 마스크로 처리해야 한다.
전체 배열·분할·생략/삽입 마스크·미검수 라벨·가중치 보존 검사는
`reports/local/assessment_feature_audit.json`에 기록한다.

## 검토 라벨 연결

`scripts.link_assessment_labels`는 검토 CSV를 `feature_bundle_id`와 `segment_id`로 결합한다.
현재 연결 결과는 `data/assessment_features_labeled_pilot`에 있으며, 원본 특징과 CSV는 보존한다.
현재 검토 CSV 64행의 라벨이 비어 있으므로 연결된 검수 정답은 0개이고 학습 가능 상태는 false다.
자동 편집 연산이나 CTC 확률을 발음 평가 정답으로 바꾸지 않는다.

```bash
.venv-baseline/bin/python -m scripts.link_assessment_labels \
  --bundle data/assessment_features_pilot \
  --reviews data/assessment_features_pilot/review_queue.csv \
  --output data/assessment_features_labeled_v2
```

CSV의 `assessment_label`은 acceptable / needs_practice / unassessable 중 하나이며,
`reviewed=true`와 `annotator_id`가 함께 있어야 검수 라벨로 반영한다. 작성 중인 라벨은 초안으로
보존하되 손실에서 제외한다. `human_reviewed`는 작성자가 검수했다는 출처이며 전문가 자격을 뜻하지 않는다.
틀린 묶음 ID·중복 이벤트·변경된 화자/분할/음소 식별자·잘못된 시간 범위는 오류로 보고한다.

| 배열 | 반영 조건 |
| --- | --- |
| assessment_targets | acceptable=0, needs_practice=1; 미검수·unassessable=-100 |
| assessment_reviewed_mask | 사람이 검수한 세 종류 라벨 모두 포함 |
| assessment_label_mask | 검수한 acceptable / needs_practice |
| assessment_loss_mask | 위 이진 라벨 중 train 분할만 포함 |
| assessment_validation_mask | 위 이진 라벨 중 validation 분할만 포함 |
| reviewed_intervals / reviewed_interval_mask | 별도로 기입·검수한 시각, 없으면 -1 / false |

검증 라벨은 optimizer 손실에 넣지 않는다. `unassessable`을 정상·오류로 강제 변환하지 않는다.
학습 준비 표시는 학습·검증 양쪽에 검수된 이진 클래스가 모두 있는지 검사하며 충분한 데이터 수나
발음 평가 성능을 보장하는 표시는 아니다.

새 묶음에는 원래 CTC·주변 특징과 분할이 그대로 들어 있고, 라벨·마스크·검수 출처만 추가한다.
수정한 시간은 별도 배열에 보관하며 특징 풀링 구간을 자동으로 교체하지 않는다.
생략 후보에 검수 시각을 적어도 원래의 관측 음소·관측 특징을 만들어내지는 않는다.
이미 검수된 묶음을 다시 입력할 때 미검수·빈 CSV 행은 기존 라벨을 지우지 않는다.
검수 라벨을 수정하면 새 출력 버전과 `label_changes.jsonl`에 변경 내역을 남긴다.
기존 출력 경로는 덮어쓰지 않는다.

`label_merge_report.json`은 연결·대기·학습/검증 마스크 수와 준비되지 않은 사유를 기록한다.
`annotations.jsonl`에는 입력 검토 기록이 있고 `label_bundle_id`와 해시로 적용한 CSV 및
원본 특징 버전을 추적한다. 이 명령은 모델 학습을 시작하지 않는다.

## 전문가 검수 전 진행 순서

2026-11-12 사용자 결정: 현재 전문가가 없으므로 64개 후보의 수작업 검수와 지도학습 평가부의
실제 학습은 보류한다. 검수 화면과 학습 코드는 이후 검증에 사용하며, 지금 검수를 마쳐야
다음 개발 단계로 갈 수 있는 것은 아니다. 실제 검수 라벨은 계속 0개다.

다음 개발 대상은 기존 CTC 결과에 발음 규칙·예외를 검색해 적용하는 RAG 경로다.
아래는 구현할 흐름이며 현재 RAG 검색·판정이 동작한다는 뜻은 아니다.

1. 기존 CTC에서 목표/관측 음소, 문맥, 대치·생략·삽입 후보와 추정 구간을 받는다.
2. 출처를 확인한 자료에서 해당 문맥의 발음 규칙·허용 변이·예외를 검색한다.
3. 찾은 규칙이 현재 구간에 적용되는지 확인하고 근거와 함께 참고 판정을 만든다.
4. 초기 결과는 **오류 후보 / 허용 변이 가능 / 판단 보류**로 표시한다. 입력·정렬이 불확실하거나
   적용할 근거를 찾지 못하면 판단 보류로 남긴다.

CTC 인식 차이에는 실제 발음 차이와 인식 오류가 함께 포함될 수 있다. RAG는 허용되는 발음의
근거를 찾아 후보를 해석하도록 구성한다. 참고 판정은 전문가 검수 정답이나 학습된 발음 평가
성능으로 보고하지 않으며, RAG 출력으로 `reviewed=true`를 채우거나 이진 학습 마스크를 켜지 않는다.
최종 정확도와 점수·임계값은 나중에 실제 검수 자료로 검증한다.

현재 가능한 개발과 뒤로 미루는 검증을 다음처럼 구분한다.

| 지금 진행 | 전문가 확보 후 진행 |
| --- | --- |
| 발음 규칙 자료의 출처·버전·적용 조건 정리 | 실제 음성·영상 구간의 정답 검수 |
| CTC 결과를 이용한 검색 질의·규칙 매칭 | 실제 발음과 CTC 인식 오류의 구분 검증 |
| 근거를 표시하는 참고 판정과 설명 화면 | 평가부 지도학습, 탐지율·오탐률·임계값 검증 |

## 발음 평가부 학습

일반 WSL 터미널에서 저장소 루트로 이동해 실행한다. VS Code와 Jupyter는 필요하지 않다.
현재 실제 검수 완료 라벨은 0개이며 **실제 평가부 학습은 아직 시작하지 않았다.**
CTC Run `ie1a4ece`와 기존 체크포인트는 완료된 상태로 보존한다.
아래 명령은 전문가 검수 자료를 확보한 뒤 사용하는 절차다. 현재 RAG 개발을 진행하기 위해
평가부 학습 조건을 완화하거나 검수 정답을 자동 생성할 필요는 없다.

```bash
cd /mnt/c/Users/user/Desktop/Malbom/Malbom-ai
.venv-baseline/bin/python -m scripts.train_assessment --check-only \
  --bundle data/assessment_features_labeled_pilot
```

`--check-only`는 특징·라벨·분할·화자·마스크를 검사한다. GPU 연산, optimizer, 학습 출력 폴더,
W&B Run을 만들지 않는다. 종료 코드는 준비됨 0, 검수 라벨 부족 2, 잘못된 입력 1이다.
현재는 학습·검증 각각의 acceptable / needs_practice가 모두 0개라 2로 종료한다.
검수 여부, 평가자, CSV와 이벤트의 일치, 이벤트별 NPZ 정답·손실 마스크를 확인하고
미검수·초안·unassessable은 이진 분류에서 제외한다. 이전 버전에서 검수한 라벨을 보존하는
증분 연결도 지원한다. 메타데이터의 준비 완료 표시만 믿고 학습하지 않는다.

검수 CSV를 확보하면 다음 명령으로 기존 출력과 겹치지 않는 새 묶음을 만든다.
웹에서 실제 구간을 재생하며 검수하려면 `ai-experiment` 브랜치의 `/review`를 사용한다.

```bash
.venv-baseline/bin/python -m scripts.link_assessment_labels \
  --bundle data/assessment_features_pilot \
  --reviews data/assessment_features_pilot/review_queue.csv \
  --output data/assessment_features_reviewed_v1
.venv-baseline/bin/python -m scripts.train_assessment --check-only \
  --bundle data/assessment_features_reviewed_v1
```

학습·검증 모두에 사람이 검수한 두 이진 클래스가 있어야 진행한다. 이는 최소 실행 조건이며,
각각 한 건씩 있다는 이유로 성능 평가에 충분해지는 것은 아니다. 두 분할의 화자는 분리하며
test 분할은 입력 자체를 거부한다. 후보의 CTC 편집 연산은 입력 힌트이고 정답 생성 규칙이 아니다.

검수 준비를 통과한 새 묶음에만 다음 학습 명령을 사용한다.

```bash
.venv-baseline/bin/python -u -m scripts.train_assessment \
  --bundle data/assessment_features_reviewed_v1 \
  --device cuda --epochs 30 --batch-size 32 --lr 0.001 \
  --wandb --wandb-mode online
```

출력은 기본적으로 `reports/local/assessment_<UTC시각>/`다. `--output`으로 지정한 기존 폴더는
덮어쓰지 않으며 원본 데이터·CTC 실행 폴더 안에 평가부 출력을 만들 수 없다. CUDA가 없으면
자동으로 CPU로 바꾸지 않고 실패한다. CPU 실험은 `--device cpu`를 명시한다.

기본 모델은 학습 가능한 파라미터 2,278개의 정규화+선형 분류기다. 현재 입력은 1,138차원으로
관측/문맥 평균·표준편차, 스칼라 10개, 유효 마스크, 목표/관측 음소 one-hot, 편집 연산을 연결한다.
없는 음소의 -1 ID와 생략 구간 특징은 마스크로 처리한다. 검수 결과·메모·검수 시각은 입력에 넣지 않는다.
정규화 평균·표준편차는 **학습 분할의 검수된 이진 이벤트만** 사용하고 체크포인트에 함께 저장한다.
`--hidden-dim 64`를 지정하면 한 은닉층의 작은 MLP로 실험할 수 있다. 기본값 0은 선형 모델이다.
학습률·epoch·모델 크기는 초기 실험 설정이며 실제 자료에서 검증된 최적값이 아니다.

학습은 저장된 특징을 읽는 것만으로 진행하며 CTC·AV 인코더는 로딩하거나 optimizer에 넣지 않는다.
손실은 가중치 없는 cross entropy다. 매 epoch 종료 시 같은 모델로 train/validation 전체의
손실·정확도·macro F1·연습 필요 탐지율·오탐률을 계산한다. 최적 모델은 검증 macro F1 최대,
동률이면 검증 손실 최소로 선택한다. 기본 판정 임계값은 0.5이며 `--threshold`로 지정한 값도
설정에 남긴다. 자동 임계값 보정, 품질 기반 판단 보류, 최종 사용자 점수는 아직 구현 범위 밖이다.

### 평가부 W&B 기록

`--wandb`를 지정하면 기본 프로젝트 `malbom-assessment`에 `pronunciation-assessment` Run을
새로 만든다. `.env`의 `WANDB_ASSESSMENT_PROJECT`와 `WANDB_ENTITY`로 프로젝트·팀을 지정한다.
기존 `WANDB_PROJECT=malbom-phoneme`는 CTC 설정으로 유지할 수 있다. 새 ID와 `resume=never`를
사용하며 활성 Run 또는 상속된 `WANDB_RUN_ID`, `WANDB_RESUME`, `WANDB_RESUME_FROM`,
`WANDB_FORK_FROM`이 있으면 혼합을 막기 위해 중단한다. 그런 환경 변수는 실행 전에 해제한다.

`--wandb` 생략은 로컬 기록만 한다. `--wandb --wandb-mode offline`은 SDK의 로컬 기록이며
클라우드 전송 성공을 뜻하지 않는다. 온라인 오류를 오프라인 성공으로 바꾸지 않는다.

| W&B 기록 | 내용 |
| --- | --- |
| assessment/epoch, assessment/optimizer_step | 평가부 epoch와 update 수 |
| train/loss, validation/loss | epoch 종료 모델의 전체 분할 평균 손실 |
| train/optimization_loss | 해당 epoch 학습 중 배치 손실의 이벤트 가중 평균 |
| train/accuracy, validation/accuracy, */macro_f1 | 고정 임계값의 정확도·두 클래스 macro F1 |
| */practice_recall | 실제 needs_practice 중 탐지 비율 TP/(TP+FN) |
| */false_alarm_rate | 실제 acceptable 중 오탐 비율 FP/(FP+TN) |
| analysis/*_confusion_matrix | 실제 클래스·예측 클래스별 네 칸의 건수 테이블 |
| analysis/*_target_phones, *_predicted_phones | 음소별 표본 수·지표, 없는 음소는 `<none>` |
| analysis/*_operations | 편집 연산별 표본 수·지표 |

모든 기록의 x축은 `assessment/epoch`다. 단일 클래스만 있는 음소 집단은 macro F1·balanced
accuracy를 null로 남기고, 양성/음성 정답이 없어서 정의되지 않는 탐지율/오탐률도 null로 남긴다.
원본 음성·영상과 평가자 메모는 업로드하지 않는다. 화자별 분석은 로컬 분석 JSON에 남긴다.

### 저장 파일과 재로딩

| 파일 | 내용 |
| --- | --- |
| best.pt / last.pt | 평가부 가중치·정규화, optimizer 상태, epoch, 설정·특징/라벨 버전 |
| config.json / bundle_meta.json | 모델·임계값·분할 수량·환경·코드 해시, 입력 메타데이터 |
| data_audit.json / selected_events.jsonl | 모든 입력 파일 해시, 실제 사용한 이벤트·검수 라벨 |
| metrics.jsonl | 매 epoch의 전체 train/validation 지표 |
| analysis_epoch_XXXX.json | 혼동행렬·음소·연산·화자별 지표 |
| best_validation.json / best_validation_predictions.jsonl | 선택 epoch의 검증 지표와 이벤트별 예측 |
| status.json / summary.json | 진행/실패/중단 상태, 성공 완료 요약과 체크포인트 해시 |

`scripts.assessment_model.load_classifier(path, device="cpu")`로 GPU 체크포인트도 CPU에서
재로딩할 수 있다. 반환값은 `(model, checkpoint)`이며 `expected_schema`를 전달하면 음소 어휘와
입력 구조가 다른 특징을 거부한다. 모델은 eval 모드로 반환된다. 저장된 optimizer 상태는
재현·후속 구현용이며 현재 명령은 기존 Run 재개를 지원하지 않는다.

### 백그라운드 실행과 로그

다음 블록은 준비 검사가 통과한 경우에만 학습을 시작한다. 로그와 PID는 실행 폴더 **옆**에
저장하므로 새 출력 폴더 조건과 충돌하지 않는다.

```bash
assessment_bundle=data/assessment_features_reviewed_v1
if .venv-baseline/bin/python -m scripts.train_assessment --check-only --bundle "$assessment_bundle"; then
  assessment_stamp=$(date -u +%Y%m%dT%H%M%S%NZ)
  assessment_run="reports/local/assessment_${assessment_stamp}"
  mkdir -p reports/local
  nohup .venv-baseline/bin/python -u -m scripts.train_assessment \
    --bundle "$assessment_bundle" --output "$assessment_run" \
    --device cuda --epochs 30 --batch-size 32 --wandb --wandb-mode online \
    > "${assessment_run}.log" 2>&1 < /dev/null &
  assessment_pid=$!
  printf '%s\n' "$assessment_pid" > "${assessment_run}.pid"
  printf 'PID=%s\n출력=%s\n로그=%s.log\n' "$assessment_pid" "$assessment_run" "$assessment_run"
fi
```

같은 셸에서 다음 명령으로 확인한다. 새 셸에서는 출력된 경로를 `assessment_run`에 넣는다.

```bash
tail -f "${assessment_run}.log"
cat "${assessment_run}/status.json"
cat "${assessment_run}/summary.json"
```

`tail -f`의 Ctrl+C는 로그 보기를 끝낸다. 학습 프로세스 중단이 필요하면 저장한 PID의
`ps -p <PID> -o pid,etime,args`를 확인한 뒤 `kill -TERM <PID>`를 실행한다.
SIGTERM은 중단 상태로 기록하고 마지막으로 완료한 epoch 체크포인트를 보존한다.
`nohup`은 터미널 종료를 처리하지만 PC 종료·WSL 종료 후 실행까지 유지하지 않는다.

### 구현 검증 범위

```bash
.venv-baseline/bin/python -m unittest discover -s tests -p 'test_assessment*.py' -v
```

추가 테스트는 임시 합성 자료에서 라벨 제외·분할 보호, 학습/검증 정규화 분리, 선형/MLP 학습,
체크포인트 저장·재로딩·동일 예측, 별도 W&B Run의 호출 내용과 업로드 실패 처리를 검사한다.
합성 라벨은 `tests/assessment_fixture.py`가 임시 폴더에만 만들며 실제 검수 CSV에 넣지 않는다.
실제 특징 묶음의 준비 점검은 `reports/local/assessment_classifier_readiness_20261112.json`에,
합성 GPU/오프라인 SDK 실행 결과는 `reports/local/assessment_synthetic_smoke_20261112.json`에 남긴다.
합성 자료의 학습 성공은 실제 발음 평가 정확도, 실제 검수 자료의 GPU 학습,
평가부 지표의 W&B 온라인 업로드를 검증한 결과가 아니다.

## Validation과 데이터 확대 순서

계획은 [validation_policy.json](../configs/validation_policy.json)에 저장했다.

최종 테스트는 **Terminal → Run Task → MalBom: final AV test VS2 VS3 (GPU + W&B)**다.
테스트 전처리가 진행 중이면 기다린 뒤 Oxford 특징 추출, AV 특징 추출, 고정된 `best.pt` 평가를
이어간다. 학습과 optimizer update는 수행하지 않는다. `test` 분할은 그대로 보존하며
학습·검증과 화자·녹음·문장 ID가 겹치면 평가를 중단한다.

```bash
.venv-baseline/bin/python -u -m scripts.run_av_evaluation --device cuda --wandb
```

현재 평가 대상은 전체 AV 실행 `phone_ctc_20261111T092359542177Z`의 8 epoch 출력층이다.
2026-11-11 최종 GPU 테스트는 VS2·VS3의 4,379문장·9화자에서 PER 3.7661%를 기록했다.
추가 optimizer update는 0이며 현재 CTC 학습·검증 자료와 화자·녹음·발화 ID 중복은 없었다.
원본 AV 체크포인트의 사전학습 자료와 관련된 AI-Hub 자료이므로 독립 서비스 사용자 평가와 구분한다.
선택 당시 검증 PER와 가중치·설정·학습 manifest의 해시를 `.plan.json`으로 고정한다.
결과는 `reports/local/test_phone_ctc_20261111T092359542177Z.json`에 기록하며
테스트 PER·CTC 손실·편집 오류 수·화자별 지표·음소 혼동과 사용한 가중치 해시를 포함한다.
`--wandb`는 별도의 `phone-ctc-test` 실행에 실제 테스트 지표를 전송한다.
이 결과도 G2P 참조 음소열 기준이며 발음 오류 판정 정확도와 구분한다.
진행 상태는 `reports/local/av_evaluation_status.json`, 특징 추출 로그는
`reports/local/av_evaluation.log`, 전처리 로그는 `reports/local/prepare_av_test.log`다.

평가 샘플은 JSON 하나/TAR 하나가 아니라 시작·종료 시각으로 자른 문장 발화다.
화자를 분리하고 같은 발화의 여러 카메라 시점을 독립 사용자 표본처럼 취급하지 않는다.
원본 AV-model의 정면 조건을 먼저 재현하기 위해 초기 카메라는 A로 시작한다.

현재 시험은 TS1의 24문장과 VS1·VS4의 8문장을 사용한다. 배치 크기 4로
1 epoch당 학습 배치 6개를 처리하고 검증 8문장을 평가한다. 8 epoch를 CPU에서 완료했다.
정면 카메라 A의 라벨 후보는 학습 32,409문장, 검증 5,044문장, 테스트 4,479문장이다.
더 큰 학습에서는 `prepare_phone_data`의 학습·검증 개수 제한을 바꾸고 미디어와 음소 검사를 통과한
manifest의 실제 길이로 epoch를 계산한다. VS2·VS3는 모델·설정을 확정한 뒤 평가한다.

재생성할 때는 새로운 출력 경로를 사용한다.

```bash
.venv-baseline/bin/python -m scripts.index_utterances
.venv-baseline/bin/python -m scripts.prepare_phone_data --train-archive TS1.tar \
  --video-limit 1 --output data/phone_pilot_repro
.venv-baseline/bin/python -m scripts.encode_phone_features --bundle data/phone_pilot_repro \
  --output data/phone_features_pilot_repro --device cpu
.venv-baseline/bin/python -m scripts.train_phone_ctc --bundle data/phone_pilot_repro \
  --features data/phone_features_pilot_repro --device cpu
```

현재 G2P는 `data/tools/KoG2P`에 준비한 규칙 기반 KoG2P를 사용한다. 코드와 규칙 파일의
Git blob을 검사한다. 숫자, 영문, 불명확 표기가 들어간 전사는 시험 선택에서 제외한다.
라벨은 `weak_kog2p`로 기록한다. [KoG2P 원본](https://github.com/scarletcho/KoG2P)

음성 시험은 원본 AV 모델의 음성 인코더를 고정해 사용한다. 입술 크롭은 영상 입력 준비를 확인했다.
영상 결합 경로에는 같은 문장의 `[T, 512]` 영상 특징 NPY를 `--video-features`로 전달한다.
원본 논문이 사용한 별도 영상 앞단의 가중치와 추출 환경을 확보하면 이 경로를 실제 AI-Hub
영상으로 검증할 수 있다. [OLKAVS 논문](https://arxiv.org/html/2301.06375)

## 전체 AV 학습

2026-11-11 사용자 GPU 시험은 24/8문장, 8 epoch와 W&B 기록까지 완료했다.
전체 전처리는 TS1~12의 학습 후보 31,798문장과 VS1·VS4의 검증 후보 4,924문장을 선택했다.
숫자·영문 등 지원하지 않는 전사와 CTC 길이가 맞지 않는 문장은 선택에서 제외했다.
미디어 검사에서 제외한 문장은 완성된 번들의 `exclusions.jsonl`에 사유를 기록한다.
전체 번들은 길이의 상·하한을 두지 않으며, 매 epoch 학습용 전체 문장을 한 번씩 사용한다.

별도 Oxford 앞단은 공식 ZIP을 `checkpoints/lrs2_lip_model.zip`에 저장해야 한다.
[공식 가중치 다운로드](https://www.robots.ox.ac.uk/~vgg/research/deep_lip_reading/models/lrs2_lip_model.zip)

WSL의 VS Code에서 **Run and Debug → MalBom: AV phone pilot (GPU + W&B) → F5**로
32문장의 AV 경로를 확인할 수 있다. 전체 실행은 **MalBom: full AV phone training (GPU + W&B)**다.
같은 작업을 터미널에서 실행할 수도 있다.

```bash
.venv-baseline/bin/python -u -m scripts.run_av_training --pilot
.venv-baseline/bin/python -u -m scripts.run_av_training
```

실행기는 필요한 경우 `scripts/install_visual_conversion.sh`로 `.venv-visual-conversion`을 만들고
그 환경의 TensorFlow로 공식 앞단 가중치를 읽는다. 학습 환경은 W&B 0.31과 protobuf 7.36.2를
사용한다. TensorFlow 2.16은 protobuf 4를 요구하므로 별도 환경에서 변환·수치 비교를 수행한다.
변환한 PyTorch 가중치를 저장한 뒤 특징 추출과 학습은 `.venv-baseline`에서 진행한다.
이후 입술 영상의 512차원 특징, OLKAVS AV 결합 특징, 음소 CTC 학습 순으로 진행한다.
전체 전처리가 다른 터미널에서 실행 중이면 완료를 기다린 뒤 다음 단계를 자동으로 진행한다.
전처리 워커의 상태는 `data/.phone_av_full.worker.json`, 학습 실행기의 상태는
`reports/local/av_pipeline_status.json`에 기록한다. 실행기의 하위 작업 로그는
`reports/local/av_pipeline.log`에도 저장한다. 재개 시 로그의 `reused`는 저장된 녹음의 재사용,
`prepared`는 새로 처리한 녹음을 뜻한다.
원본 앞단 소스와 가중치 해시, 전처리 설정, 수치 비교 결과를 특징 메타데이터에 남긴다.
[Oxford 원본 구현](https://github.com/afourast/deep_lip_reading/tree/8a391102c22c546373ccdf4bd496825ea3521443),
[TensorFlow 체크포인트 로더](https://www.tensorflow.org/api_docs/python/tf/train/load_checkpoint)

공식 Oxford 가중치 88개 텐서를 변환했고 TensorFlow와 PyTorch 출력의 수치 비교를 통과했다.
실제 음성·영상 32문장의 512차원 영상 특징과 256차원 AV 결합 특징을 생성했다.
학습 24문장·검증 8문장의 AV CTC CPU 시험에서 8 epoch를 완료했고 검증 PER는 14.53%였다.
이는 G2P 약한 라벨에 대한 소규모 시험 결과이며 발음 오류 판정 성능은 추가 검증 대상이다.
범위·역전파 검사 결과는 `reports/local/phone_ctc_scope_audit.json`에 기록했다.
실제 디코더 FPS인 `mouth_fps`를 크롭과 특징 추출의 프레임 수 검사에 함께 사용한다.
전체 36,675문장의 프레임 수 메타데이터가 이 기준과 일치했다.
전처리는 `data/.phone_av_full.partial`에 녹음별 완료 상태를 저장하며 같은 옵션의 `--resume`으로
이어갈 수 있다. 처리 로그는 `reports/local/prepare_av_full.log`다.

전체 첫 실행의 기본값은 배치 32와 8 epoch다. 1 epoch마다 검증 전체를 평가하고 가장 낮은
PER의 출력층을 저장한다. 원본 영상 앞단·음성/영상 인코더·결합부는 고정하며 CTC 출력층을 학습한다.
이 설정은 첫 전체 실험의 출발점이다. 첫 전체 GPU 실행의 CTC 학습·검증은 W&B 기록 기준 약 13분이 걸렸다.
이는 전처리와 특징 추출을 완료한 뒤의 시간이다.
새로 학습하는 가중치는 LayerNorm과 음소 선형 출력층의 12,591개 파라미터다.
이후 CTC 시간 정렬·원문 비교·구간 특징 추출과 평가부 학습 실행부를 추가했다.
평가부의 실제 검수 자료 학습·성능 검증과 RAG를 연결한 참고 판정은 후속 범위다.

워커 상태 갱신의 지연 시간은 상태 파일에 기록한다. 갱신 지연만으로 실행기를 종료하지 않으며,
완성된 번들과 워커의 종료 상태를 확인해 다음 단계로 넘어간다.

이 Codex 셸에서는 PyPI DNS 조회가 실패했고 CUDA가 노출되지 않았다.
추가 의존성 설치와 GPU 실행은 네트워크·CUDA가 확인된 일반 WSL의 VS Code에서 수행한다.

사용자가 설명한 1~240 묶음의 공식 전체 목록은 아직 대조하지 않았다.
추가 데이터를 받을 때는 연속된 번호만 고르기보다 성별·화자·녹음 조건의 분포를 확인한다.
새 자료만 차례로 학습하고 이전 자료를 모두 빼는 방식보다 이전·신규 학습 자료를
함께 샘플링하는 실험부터 시작한다. 학습 데이터 구성이 바뀌면 새 W&B run과 manifest 버전을 남긴다.
추가 자료에도 고정한 검증·테스트 화자가 들어 있으면 학습에서 제외한다.
