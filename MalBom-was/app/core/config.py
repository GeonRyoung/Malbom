from datetime import UTC, datetime
from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# 실행 코드가 채택한 API 계약 버전
CONTRACT_VERSION = "0.2.5"
SERVICE_NAME = "malbom-was"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    coach_enabled: bool = False
    therapist_review_enabled: bool = True
    coach_practical_enabled: bool = False
    coach_practice_cue_enabled: bool = False
    coach_ollama_enabled: bool = False
    coach_ollama_port: int = Field(default=11434, ge=1, le=65535)
    coach_evidence_file: str | None = None
    coach_release_file: str | None = None

    database_url: SecretStr
    csrf_secret_key: SecretStr = Field(min_length=32)
    allowed_origins: Annotated[list[str], NoDecode] = []
    content_image_hosts: Annotated[list[str], NoDecode] = []
    cookie_secure: bool = True
    current_terms_version: str | None = Field(default=None, min_length=1, max_length=64)
    current_privacy_version: str | None = Field(default=None, min_length=1, max_length=64)
    registration_enabled: bool = False
    dev_test_notices: bool = False
    terms_document_url: str | None = None
    privacy_document_url: str | None = None
    terms_effective_at: datetime | None = None
    privacy_effective_at: datetime | None = None
    password_blocklist_path: str | None = None
    mail_web_origin: str | None = None
    smtp_host: str | None = None
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_security: Literal["starttls", "tls", "plain"] = "starttls"
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str | None = None

    @field_validator("allowed_origins", "content_image_hosts", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("allowed_origins")
    @classmethod
    def explicit_origins(cls, values: list[str]) -> list[str]:
        for value in values:
            parts = urlsplit(value)
            if (
                parts.scheme not in {"http", "https"}
                or not parts.hostname
                or parts.path
                or parts.query
                or parts.fragment
                or parts.username
                or "*" in value
                or any(char.isspace() for char in value)
            ):
                raise ValueError("Origin은 명시적인 http(s) origin이어야 합니다.")
        return values

    @field_validator(
        "current_terms_version",
        "current_privacy_version",
        "terms_document_url",
        "privacy_document_url",
        "terms_effective_at",
        "privacy_effective_at",
        "password_blocklist_path",
        "mail_web_origin",
        "smtp_host",
        "smtp_username",
        "smtp_password",
        "smtp_from",
        mode="before",
    )
    @classmethod
    def empty_policy_is_unconfigured(cls, value: object) -> object:
        return None if value == "" else value


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if not settings.dev_test_notices or settings.registration_enabled:
        return settings
    # An operator configuring real policies owns the whole pair, even if incomplete.
    if any(
        (
            settings.current_terms_version,
            settings.current_privacy_version,
            settings.terms_document_url,
            settings.privacy_document_url,
            settings.terms_effective_at,
            settings.privacy_effective_at,
        )
    ):
        return settings
    notice = (
        "https://github.com/MoMuSE-AI/MalBom-was/blob/"
        "970ad08e8a71c9028388968bab208875d0d34489/deploy/notices/team-test-v1.md"
    )
    effective = datetime(2026, 11, 19, 15, tzinfo=UTC)
    return settings.model_copy(
        update={
            "current_terms_version": "team-test-v1",
            "current_privacy_version": "team-test-v1",
            "terms_document_url": notice + "#이용-안내",
            "privacy_document_url": notice + "#데이터-처리-안내",
            "terms_effective_at": effective,
            "privacy_effective_at": effective,
        }
    )
