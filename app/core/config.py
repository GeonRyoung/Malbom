from functools import lru_cache
from typing import Annotated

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
    cookie_secure: bool = True

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
