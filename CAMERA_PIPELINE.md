# 실제 카메라 → 음소 → RAG 실행

현재 연결은 기존 PC용 AV 추론 화면을 재사용한다.

1. 테스트 Web `/practice/pairs`에서 콘텐츠를 선택하고 **카메라 촬영·실제 추론 열기**를 누른다.
2. 열린 로컬 phone_lab에서 카메라·마이크를 켜고 1~20초 녹화한다.
3. 녹화한 영상에서 입 전체가 들어가도록 영역을 지정하고 **음소 분석하기**를 누른다.
4. **실제 추론 음소를 말봄 RAG 분석으로 보내기**를 누른다.
5. 원래 Web에서 WAS → AI 쌍 정렬 → RAG → AI → WAS 저장 → Web 결과 표시를 자동 실행한다.

실제 미디어 추론은 별도 로컬 AI 화면에서 먼저 수행한다. 영상 바이트를 WAS에
업로드하는 단일 API는 아니다. 추론된 음소·시간·불확실성만 WAS에 보낸다.
촬영은 영상과 음성을 함께 사용하는 AV 모델이며 무음 입모양 전용 모델이 아니다.
모델이 없으면 실패하며 합성 결과로 대체하지 않는다. 합성 JSON 시험 버튼은 별도다.
발음 판정 기준은 WAS 콘텐츠의 기준 읽기이며, phone_lab의 G2P 음소열과 다를 수 있다.

## 다른 PC에서 가져올 파일

기존에 추론에 성공했던 **같은 MalBom-ai 폴더**에서 다음 상대 경로를 그대로 복사한다.
가중치 파일만 복사하면 학습 당시 구성 검증을 통과할 수 없다.

```
checkpoints/audio_visual.pt
checkpoints/oxford_visual_frontend.pt
reports/local/phone_ctc_20261111T092359542177Z/best.pt
reports/local/phone_ctc_20261111T092359542177Z/config.json
reports/local/phone_ctc_20261111T092359542177Z/summary.json
data/phone_av_full/meta.json
data/phone_av_full/manifest.jsonl
data/phone_av_features_full/meta.json
data/tools/KoG2P/g2p.py
data/tools/KoG2P/rulebook.txt
```

실제로 사용한 run 폴더가 다르면 그 폴더의 세 파일과 일치하는 메타데이터를 가져오고
실행 시 `-RunDir`로 지정한다. 전체 학습 영상/특징 파일은 새 카메라 입력 추론에
필요하지 않다. 기존 검증 샘플 재생에는 해당 원본 샘플이 별도로 필요하다.
이 파일들은 Git에 커밋하지 않는다.

## Windows CPU 환경

가중치 복사 전에도 촬영 화면만 실행할 수 있다:

```powershell
.venv-camera/Scripts/python.exe -m scripts.phone_lab --capture-only
```

이 모드는 카메라·녹화·입 영역 지정을 제공하지만 실제 추론은 비활성화하며,
추론 API도 503으로 거절한다. 가중치를 복사한 후 촬영 전용 서버를 종료하고
아래 정상 모델 실행 명령으로 다시 시작한다.

이 작업에서는 `.venv-camera`에 Python 3.12와 CPU 추론 의존성을 별도로 준비한다.
새 PC에서 재구성할 경우 MalBom-ai 폴더에서:

```powershell
uv venv .venv-camera --python 3.12
uv pip install --python .venv-camera/Scripts/python.exe torch==2.7.1 --index-url https://download.pytorch.org/whl/cpu
uv pip install --python .venv-camera/Scripts/python.exe -r requirements/camera-cpu.txt
.venv-camera/Scripts/python.exe -m scripts.camera_preflight
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start_camera.ps1
```

CPU 실행은 GPU보다 느릴 수 있다. 먼저 짧은 ‘나무’ 촬영으로 시작한다.
Windows에서는 카메라 추론을 지원하며, POSIX 파일 잠금을 쓰는 별도 전문가 CSV
검수 기능은 비활성화한다. 기존 Linux 검수 기능의 잠금 방식은 유지한다.
직접 촬영은 WAV를 별도 생성하므로 FFmpeg 없이 가능하다. 파일 업로드에서 영상에
내장된 소리를 읽으려면 FFmpeg가 추가로 필요하다. 서버는 127.0.0.1:8765에서만 연다.

## 전달 검증

Web은 지정한 로컬 origin, 자신이 연 창, 일회 nonce, 콘텐츠 원문, AV 모델 메타데이터를
확인한다. 다른 창/다른 콘텐츠의 결과를 저장하지 않는다. 카메라 창은 명시적인 보내기
클릭에서만 전송하며 마이크·영상 원본은 메시지에 포함하지 않는다.
서버 쪽은 기존 음소 요청 검증 및 인증/CSRF/멱등성 정책을 적용한다.
이것은 로컬 실험 연결이며 브라우저가 보낸 모델 메타데이터를 암호학적으로 증명하지는 않는다.
