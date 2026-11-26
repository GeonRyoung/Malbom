#!/usr/bin/env bash
# Run after the development WAS passes its own health checks.
set -euo pipefail
[[ "${PROJECT:?}" == malbom-dev ]]
export AVATAR_IMAGE="${API_IMAGE:?}-avatar"
compose=(docker compose --project-name "$PROJECT" --file compose.yml)
previous=$("${compose[@]}" ps -q avatar)
if [[ -n "$previous" ]]; then
  previous=$(docker inspect --format '{{.Config.Image}}' "$previous")
fi
route=nginx-routes/avatar.conf
backup=$(mktemp)
had_route=false
if [[ -f "$route" ]]; then cp "$route" "$backup"; had_route=true; fi
trap 'rm -f "$backup"' EXIT

rollback() {
  if "$had_route"; then cp "$backup" "$route"; else rm -f "$route"; fi
  if [[ -n "$previous" ]]; then
    AVATAR_IMAGE="$previous" "${compose[@]}" up -d --no-deps --wait avatar
  else
    "${compose[@]}" stop avatar
  fi
  "${compose[@]}" exec -T nginx nginx -s reload
}
"${compose[@]}" pull avatar
trap rollback ERR
"${compose[@]}" up -d --no-deps --wait --wait-timeout 60 avatar
install -m 644 "$GITHUB_WORKSPACE/deploy/avatar.nginx.conf" "$route"
"${compose[@]}" exec -T nginx nginx -t
"${compose[@]}" exec -T nginx nginx -s reload
# The old nginx workers may serve a request just after the reload signal.
# /avatar/ was already routed by the old config, so also wait for a path that only the new routes serve.
curl --retry 8 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:8080/avatar/ -o /dev/null
curl --retry 8 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:8080/vendor/mediapipe/face_landmarker.task -o /dev/null
python3 "$GITHUB_WORKSPACE/avatar/check.py" http://127.0.0.1:8080
