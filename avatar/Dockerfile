FROM debian:bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev libespeak-ng-dev && rm -rf /var/lib/apt/lists/*
COPY speech.c /src/speech.c
RUN cc -O2 -Wall -Wextra /src/speech.c -lespeak-ng -o /ko-speech

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends gunicorn python3-flask libespeak-ng1 espeak-ng-data && rm -rf /var/lib/apt/lists/*
COPY --from=build /ko-speech /usr/local/bin/ko-speech
WORKDIR /app
COPY app.py alignment.py ./
COPY server/ server/
COPY web/ web/
USER 65534:65534
EXPOSE 8766
# Audio tokens are shared by the threads of this one worker.
CMD ["gunicorn", "--workers", "1", "--threads", "2", "--bind", "0.0.0.0:8766", "app:app"]
