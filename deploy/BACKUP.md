# PostgreSQL 백업 및 격리 복원

PostgreSQL 17 단일 DB의 논리 백업과 별도 임시 DB 복원 연습을 수행한다.
운영 DB 교체, 자동 삭제, 보관 주기 확정, 외부 저장소 전송은 수행하지 않는다.
Docker와 Python 3.11 이상이 필요하다. 서버 배포 시 `db_backup.py`가 배포 폴더로 복사된다.

## 백업

Linux 서버에서 접근 권한이 제한된 별도 디렉터리를 먼저 준비한다.
기존 디렉터리의 권한은 자동 변경하지 않으므로 소유자와 권한을 점검한다.
Windows 로컬 실험에서는 POSIX chmod가 ACL을 제한하지 않으므로 가상 데이터만 사용한다.

```bash
sudo install -d -m 700 /var/backups/malbom-dev
cd /opt/malbom-dev
python3 db_backup.py backup --container malbom-dev-db-1 --output /var/backups/malbom-dev
```

백업 명령은 해당 디렉터리에 쓰기 가능한 소유자 권한으로 실행한다.
프로덕션은 운영자가 확인한 별도 컨테이너/디렉터리를 지정한다. 도구는 명시한 Compose `db`
서비스의 컨테이너 ID를 고정하고 `pg_dump --format=custom`으로 일관된 스냅샷을 생성한다.
DB 역할, 서버 설정 및 외부 파일은 포함하지 않는다. 계정·세션·토큰 등 DB 내 민감 정보는 포함된다.
새 폴더는 0700, 파일은 0600으로 생성하며 기존 백업을 덮어쓰지 않는다. 불완전한 출력은 제거한다.
`manifest.json`의 SHA-256과 크기는 손상 탐지용이며 암호화나 발신자 인증을 대신하지 않는다.
출력을 Git, CI artifact, 메신저에 올리지 않는다. 외부 보관은 암호화·접근 제어 정책 승인 후 설정한다.

## 별도 DB 복원 연습

```bash
# 해당 백업을 사용할 앱 버전의 Alembic revision을 정확히 지정한다.
python3 db_backup.py verify /var/backups/malbom-dev/백업폴더 --expected-revision 0009
```

해시를 먼저 검증하고 네트워크·공개 포트·원본 볼륨이 없는 새 PostgreSQL 컨테이너를 만든다.
데이터는 tmpfs를 사용하므로 복원할 DB 크기에 맞는 메모리가 필요하다. 신뢰하는 자체 백업만 입력한다.
`pg_restore --single-transaction --exit-on-error`로 복원하며 실패나 revision 불일치를 성공으로 처리하지 않는다.
결과에는 revision, 테이블별 행 수, 걸린 시간만 출력한다. 생성한 컨테이너는 성공/실패 모두 제거한다.
강제 종료/호스트 장애 시 `malbom.restore-drill=true` 라벨로 잔여 컨테이너를 확인하고 정리한다.

이 검사는 DB 복원 성공이며 앱 로그인·서비스 전환 성공을 뜻하지 않는다.
운영 장애 시에는 쓰기/메일 워커 정지 → 별도 DB 복원 → 호환 앱 검증 → 연결 전환 → 검증 순서로
진행해야 한다. 이 도구에는 운영 DB 덮어쓰기나 연결 자동 전환 기능이 없다.
복원은 과거 세션·탈퇴 전 데이터까지 되살릴 수 있으므로 세션 무효화와 삭제 요청 재반영 절차를
확정한 뒤 서비스를 재개한다. 백업 주기/RPO/RTO/보관 기한/삭제 정책은 #16에서 확정한다.

## 재현 및 CI

```bash
docker compose -f tests/integration/compose.yml up --build --detach --wait --wait-timeout 180
uv run python scripts/run_postman.py --label backup
docker compose -f tests/integration/compose.yml stop nginx api worker
uv run python -m scripts.check_backup_restore
docker compose -f tests/integration/compose.yml down --volumes
```

CI는 실제 API 회귀 후 쓰기를 중지한 전용 가상 DB에서 백업/복원을 수행한다.
모든 public 테이블 데이터의 정렬된 해시가 원본과 같은지, 제약 조건 검증과 원본 불변성을 확인한다.
행 데이터·비밀번호·덤프는 artifact로 보내지 않고 `backup-restore.summary.json`만 보관한다.
실패 시 CI/배포도 실패한다. 운영 백업 스케줄·별도 장애 영역 보관·실서비스 복구는 미완료다.
프로젝트/DB 격리, writer 중지, 데이터 일치 검증은 명시적인 실패 조건으로 처리하므로
`python -O`에서도 생략되지 않는다. 프록시 검증 역시 최적화 모드에서 오류 판정을 유지한다.

참고: [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html),
[pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html).
