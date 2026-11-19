from datetime import datetime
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

    database_url: SecretStr
    csrf_secret_key: SecretStr = Field(min_length=32)
    allowed_origins: Annotated[list[str], NoDecode] = []
    content_image_hosts: Annotated[list[str], NoDecode] = []
    cookie_secure: bool = True
    current_terms_version: str | None = Field(default=None, min_length=1, max_length=64)
    current_privacy_version: str | None = Field(default=None, min_length=1, max_length=64)
    registration_enabled: bool = False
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
    malbom_analysis_ai_url: str | None = None
    malbom_analysis_token: SecretStr | None = Field(default=None, min_length=32)

    @field_validator("malbom_analysis_ai_url")
    @classmethod
    def analysis_url(cls, value):
        if value:
            cls.explicit_origins([value])
        return value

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
    return Settings()
