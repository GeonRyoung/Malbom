import json
from pathlib import Path

from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from app.coach.public_reference import PublicReferenceSearch

from .internal import authenticate

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
released = json.loads(Path(__file__).with_name("released.json").read_text(encoding="utf8"))
reference = PublicReferenceSearch()


class EvidenceQuery(BaseModel):
    rule_ids: list[str] = Field(max_length=128)


class ReferenceQuery(BaseModel, extra="forbid"):
    question: str = Field(min_length=1, max_length=300)


@app.post("/reference", dependencies=[Depends(authenticate)])
def public_reference(query: ReferenceQuery):
    return reference.lookup(query.question)


@app.get("/health")
def health():
    return {"ready": True, "releasedRules": len(released)}


@app.post("/evidence", dependencies=[Depends(authenticate)])
def evidence(query: EvidenceQuery):
    return {rule: released[rule] for rule in set(query.rule_ids) if rule in released}
