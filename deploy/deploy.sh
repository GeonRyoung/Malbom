#!/usr/bin/env bash
# 사용법: API_IMAGE=<이미지> PROJECT=<compose 프로젝트 이름> bash deploy.sh
# compose.yml, nginx.conf, .env가 있는 폴더에서 실행한다.
# SKIP_PULL=true 이면 로컬 이미지를 사용한다. (CI 검증용)
set -euo pipefail

: "${API_IMAGE:?API_IMAGE가 필요합니다}"
: "${PROJECT:?PROJECT가 필요합니다}"

STATE_FILE=.current-image
PUBLIC_PORT=$(grep -E '^PUBLIC_PORT=' .env | cut -d= -f2)
HEALTH_URL="http://127.0.0.1:${PUBLIC_PORT}/api/v1/health"

previous_image=""
if [[ -f "$STATE_FILE" ]]; then
  previous_image=$(cat "$STATE_FILE")
fi

compose() {
  docker compose --project-name "$PROJECT" --env-file .env --file compose.yml "$@"
}

start_services() {
  if [[ -f signup.env ]] && grep -Eq $'^MAIL_WORKER_ENABLED=true\r?$' signup.env; then
    compose --profile mail up --detach --wait --wait-timeout 90 analysis-worker api nginx mail-worker
  else
    compose up --detach --wait --wait-timeout 90 analysis-worker api nginx
    # 가입 비활성화 시 이전 배포에서 실행했던 워커도 멈춘다.
    compose --profile mail stop mail-worker
  fi
}

check_health() {
  local attempt
  for attempt in $(seq 1 15); do
    if curl --fail --silent --show-error --max-time 3 "$HEALTH_URL"; then
      echo
      return 0
    fi
    echo "health 대기 중 ($attempt/15)"
    sleep 2
  done
  return 1
}

export API_IMAGE
# A persistent service credential is local to this Compose project.
umask 077
if [[ ! -s .analysis-service-key ]]; then
  openssl rand -hex 32 > .analysis-service-key
fi
ANALYSIS_SERVICE_KEY=$(cat .analysis-service-key)
export ANALYSIS_SERVICE_KEY

if [[ "$PROJECT" == "malbom-prod" ]]; then
  compose --profile avatar up --detach --wait --wait-timeout 90 avatar
fi

if [[ "${SKIP_PULL:-false}" != "true" ]]; then
  compose pull api
fi

compose up --detach --wait --wait-timeout 90 db

# 마이그레이션이 실패하면 기존 컨테이너를 그대로 두고 배포를 중단한다.
compose run --rm --no-deps api alembic upgrade head

coda_notes=$(sed -n 's/^MALBOM_COACH_UNREVIEWED_NOTES=//p' .env)
if start_services && check_health && compose exec -T -e "EXPECTED_CODA_NOTES=${coda_notes:-0}" analysis-worker python -m app.analysis.smoke; then
  if [[ "$PROJECT" == "malbom-prod" ]]; then
    web_host=$(sed -n 's/^PROD_WEB_HOST=//p' .env)
    [[ "$web_host" =~ ^[a-z0-9]+([.-][a-z0-9]+)*$ ]]
    # Recreate to pick up existing file bind mounts even after a previous deploy replaced an inode.
    compose up --detach --no-deps --force-recreate --wait nginx
    compose exec -T nginx nginx -t
    compose --profile https up --detach --wait --wait-timeout 45 https
    compose exec -T https caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
    # Verify the public certificate and the proxied API before redirecting HTTP clients.
    curl --fail --silent --show-error --retry 30 --retry-all-errors --retry-delay 3 \
      --max-time 5 --resolve "$web_host:443:127.0.0.1" "https://$web_host/api/v1/health"
    if grep -Fxq 'SIGNUP_ENV_FILE=./invited-test-v1.env' .env; then
      for path in /api/v1/policies/current /notices/invited-test-v1.html; do
        curl -fsS --max-time 5 --resolve "$web_host:443:127.0.0.1" "https://$web_host$path" -o /dev/null
      done
    fi
    printf 'server { listen 80 default_server; server_name _; return 308 https://%s$request_uri; }\n' \
      "$web_host" > nginx-routes/redirect.http.tmp
    mv nginx-routes/redirect.http.tmp nginx-routes/redirect.http
    compose exec -T nginx nginx -t
    compose exec -T nginx nginx -s reload
  fi
  if [[ "$PROJECT" == "malbom-dev" && ! -e .sample-tree-v1-installed ]]; then
    compose exec -T api python -m app.db.seed --development --word-only
    touch .sample-tree-v1-installed
  fi
  if [[ "$PROJECT" == "malbom-dev" && ! -e .sample-gift-blocks-v1-installed ]]; then
    compose exec -T api python -m app.db.seed --development --block-gift
    touch .sample-gift-blocks-v1-installed
  fi
  echo "$API_IMAGE" >"$STATE_FILE"
  docker image prune --all --force --filter "until=168h" >/dev/null
  echo "배포 완료: $API_IMAGE"
  exit 0
fi

echo "배포 실패: health 확인에 실패했습니다." >&2
compose logs --tail 50 api >&2 || true

if [[ -z "$previous_image" ]]; then
  echo "되돌릴 이전 버전이 없습니다." >&2
  exit 1
fi

# 마이그레이션은 되돌리지 않는다. 이전 버전이 모르는 스키마가 적용됐다면 health가 실패하며,
# 이 경우 수동 복구가 필요하다.
echo "이전 버전으로 되돌립니다: $previous_image" >&2
export API_IMAGE="$previous_image"
if start_services && check_health; then
  echo "되돌리기 완료: $previous_image" >&2
else
  echo "되돌리기도 실패했습니다. 수동 확인이 필요합니다." >&2
fi
exit 1
