"""Shared wire-format models and validation, independent of API routers."""

import re
import unicodedata
from typing import Annotated

from email_validator import EmailNotValidError, validate_email
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel


def normalize_email(value: str) -> str:
    try:
        validate_email(value, check_deliverability=False, allow_smtputf8=False)
    except EmailNotValidError:
        raise ValueError("이메일 형식을 확인해 주세요.") from None
    return value.lower()


EmailAddress = Annotated[
    str,
    Field(max_length=254, pattern=r"^[\x21-\x7E]+$", json_schema_extra={"format": "email"}),
    AfterValidator(normalize_email),
]
Timestamp = Annotated[str, Field(pattern="Z$")]


class OutputModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)

    @field_validator(
        "name",
        "display_name",
        "description",
        "title",
        "practice_text",
        "pronunciation_text",
        "summary",
        "instruction",
        "alt_text",
        mode="wrap",
        check_fields=False,
    )
    @classmethod
    def display_text(cls, value, handler):
        value = handler(value)
        if value is None:
            return None
        if any(unicodedata.category(char).startswith("C") for char in value):
            raise ValueError("제어문자는 허용하지 않습니다.")
        if re.search(r"<[^>]*>", value):
            raise ValueError("HTML markup은 허용하지 않습니다.")
        return handler(unicodedata.normalize("NFC", value).strip())


class PageMeta(OutputModel):
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=100)
    total_items: int = Field(ge=0)
    total_pages: int = Field(ge=0)
