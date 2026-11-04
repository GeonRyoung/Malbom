from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from app.core.config import CONTRACT_VERSION, SERVICE_NAME
from app.core.errors import service_unavailable
from app.db.readiness import is_ready

router = APIRouter()


class Health(BaseModel):
    status: Literal["ok"]
    service: Literal["malbom-was"]
    contractVersion: str


@router.get("/health", operation_id="getHealth", response_model=Health)
def get_health() -> Health:
    if not is_ready():
        raise service_unavailable()
    return Health(status="ok", service=SERVICE_NAME, contractVersion=CONTRACT_VERSION)
