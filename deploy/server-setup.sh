#!/usr/bin/env bash
# 서버 초기 세팅. Ubuntu 24.04에서 root로 한 번 실행한다. 다시 실행해도 안전하다.
# 커널 업데이트 위험을 피하기 위해 apt upgrade는 실행하지 않고 필요한 패키지만 설치한다.
# 사용법: bash server-setup.sh
set -euo pipefail

DEPLOY_USER=deploy
DEPLOY_DIRS=(/opt/malbom-dev /opt/malbom-prod)

if [[ "$(id -u)" -ne 0 ]]; then
  echo "root로 실행해 주세요." >&2
  exit 1
fi

# shellcheck disable=SC1091
. /etc/os-release
if [[ "${ID:-}" != "ubuntu" ]]; then
  echo "Ubuntu에서만 지원합니다. 현재: ${ID:-알 수 없음}" >&2
  exit 1
fi

echo "== 1. Docker 설치 =="
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install --yes ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${VERSION_CODENAME}
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get install --yes docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

echo "== 2. 배포 계정 생성 =="
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  # 비밀번호 없는 계정으로 만들어 SSH 비밀번호 로그인을 막는다.
  useradd --create-home --shell /bin/bash "$DEPLOY_USER"
fi
usermod --append --groups docker "$DEPLOY_USER"

echo "== 3. 배포 폴더 생성 =="
for dir in "${DEPLOY_DIRS[@]}"; do
  install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" -m 750 "$dir"
done

echo "== 4. 결과 확인 =="
docker --version
docker compose version
runuser -u "$DEPLOY_USER" -- docker ps >/dev/null
echo "배포 계정의 Docker 권한: 정상"
ls -ld "${DEPLOY_DIRS[@]}"

echo "== 5. 80, 8080 포트 사용 여부 =="
if ss -ltn | grep -E ':(80|8080)\s'; then
  echo "경고: 위 프로그램이 포트를 사용 중이라 배포가 실패할 수 있습니다." >&2
else
  echo "사용 중인 프로그램 없음"
fi

echo "서버 세팅 완료. 이어서 러너를 등록해 주세요."
