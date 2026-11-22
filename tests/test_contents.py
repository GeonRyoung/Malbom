import json
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from jsonschema import Draft202012Validator
from pydantic import ValidationError
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from app.api.v1.contents import GuideStep
from app.db.base import Base
from app.db.content import Content
from app.db.engine import get_engine
from app.db.readiness import make_alembic_config
from app.db.seed import CATEGORY_ID, CONTENT_ID, SECOND_CONTENT_ID, seed_development
from tests.test_errors import assert_problem

PATH = "/api/v1/contents"


@pytest.fixture
def populated(migrated_env):
    seed_development(get_engine())
    with Session(get_engine()) as session, session.begin():
        for status in ("draft", "archived"):
            session.add(
                Content(
                    id=str(uuid4()),
                    category_id=CATEGORY_ID,
                    title=status,
                    kind="word",
                    difficulty="beginner",
                    practice_text=status,
                    pronunciation_text=None,
                    summary="비공개",
                    estimated_seconds=30,
                    sort_order=0,
                    status=status,
                )
            )


def test_category_shape_sort_and_no_page(populated, client):
    response = client.get("/api/v1/content-categories")
    assert response.status_code == 200
    assert set(response.json()) == {"items"}
    assert [r["code"] for r in response.json()["items"]] == ["daily_words", "daily_sentences"]
    assert response.json()["items"][0]["sortOrder"] == 0
    assert response.headers["cache-control"] == "no-store"


def test_list_published_only_and_no_internal_fields(populated, client):
    response = client.get(PATH)
    assert response.status_code == 200
    body = response.json()
    assert body["page"] == {"page": 1, "pageSize": 20, "totalItems": 2, "totalPages": 1}
    assert [r["id"] for r in body["items"]] == [CONTENT_ID, SECOND_CONTENT_ID]
    assert body["items"][0]["pronunciationText"] is None
    assert not {"status", "createdAt", "updatedAt", "guideSteps"} & body["items"][0].keys()


def test_detail_guide_and_utc(populated, client):
    response = client.get(f"{PATH}/{CONTENT_ID}")
    assert response.status_code == 200
    body = response.json()
    assert body["guideSteps"][0]["image"] is None
    assert body["updatedAt"].endswith("Z")
    assert "status" not in body


def test_hidden_and_missing_detail_are_same_404(populated, client):
    with Session(get_engine()) as session:
        hidden = session.scalars(select(Content.id).where(Content.status != "published")).all()
    for value in [*hidden, str(uuid4())]:
        response = client.get(f"{PATH}/{value}")
        assert_problem(response, status=404, code="NOT_FOUND", instance=f"{PATH}/{value}")


def test_filters_and_missing_category(populated, client):
    params = {"categoryId": CATEGORY_ID, "kind": "word", "difficulty": "beginner", "q": " 나무 "}
    assert len(client.get(PATH, params=params).json()["items"]) == 1
    params["kind"] = "sentence"
    assert client.get(PATH, params=params).json()["items"] == []
    assert client.get(PATH, params={"categoryId": str(uuid4())}).json()["page"]["totalItems"] == 0


def test_paging_empty_page_keeps_total(populated, client):
    assert (
        client.get(PATH, params={"page": 2, "pageSize": 1}).json()["items"][0]["id"]
        == SECOND_CONTENT_ID
    )
    body = client.get(PATH, params={"page": 3, "pageSize": 1}).json()
    assert body["items"] == []
    assert body["page"] == {"page": 3, "pageSize": 1, "totalItems": 2, "totalPages": 2}


def test_empty_database(migrated_env, client):
    assert client.get(PATH).json() == {
        "items": [],
        "page": {"page": 1, "pageSize": 20, "totalItems": 0, "totalPages": 0},
    }
    assert client.get("/api/v1/content-categories").json() == {"items": []}


@pytest.mark.parametrize("q", ["%", "_", "\\", "cAsE", "본문"])
def test_literal_search_and_title_or_practice_text(populated, client, q):
    with Session(get_engine()) as session, session.begin():
        value = session.get(Content, CONTENT_ID)
        value.title = "Case 50%_\\ test"
        value.practice_text = "본문 검색"
    body = client.get(PATH, params={"q": q}).json()
    assert [v["id"] for v in body["items"]] == [CONTENT_ID]


def test_order_tie_uses_id(populated, client):
    with Session(get_engine()) as session, session.begin():
        session.get(Content, SECOND_CONTENT_ID).sort_order = 0
    assert [r["id"] for r in client.get(PATH).json()["items"]] == [CONTENT_ID, SECOND_CONTENT_ID]


@pytest.mark.parametrize(
    "params",
    [
        [("q", "나무"), ("q", "나무")],
        {"unknown": 1},
        {"page_size": 1},
        {"page": "1.0"},
        {"pageSize": 101},
        {"categoryId": "bad"},
        {"kind": "bad"},
        {"difficulty": "bad"},
        {"q": ""},
        {"q": "   "},
        {"q": "a" * 101},
        {"q": "<b>hi</b>"},
        {"q": "a\x00b"},
    ],
)
def test_invalid_query_is_422_without_db(client, params):
    assert_problem(
        client.get(PATH, params=params), status=422, code="VALIDATION_ERROR", instance=PATH
    )


def test_nfc_search(populated, client):
    assert client.get(PATH, params={"q": "나무"}).json()["page"]["totalItems"] == 1


@pytest.mark.parametrize(
    "value", ["bad", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", "11111111-1111-1111-8111-111111111111"]
)
def test_invalid_path_id(client, value):
    assert client.get(f"{PATH}/{value}").status_code == 422


def test_detail_and_categories_reject_query_and_body(client):
    for path in ["/api/v1/content-categories", f"{PATH}/{CONTENT_ID}"]:
        assert client.get(path + "?foo=1").status_code == 422
        assert client.request("GET", path, content=b"{}").status_code == 400


def test_missing_database_returns_safe_503(client):
    response = client.get(PATH)
    assert_problem(response, status=503, code="SERVICE_UNAVAILABLE", instance=PATH)


def test_unmigrated_database_returns_503(configured_env, client):
    assert client.get(PATH).status_code == 503


def test_seed_idempotent_and_preserves_edits(populated):
    engine = get_engine()
    with Session(engine) as session, session.begin():
        item = session.get(Content, CONTENT_ID)
        item.title = "수정된 제목"
        item.revision = 2
        old_time = item.updated_at
        count = session.scalar(select(func.count()).select_from(Content))
    assert seed_development(engine) == {"content_categories": 0, "contents": 0}
    with Session(engine) as session:
        item = session.get(Content, CONTENT_ID)
        assert item.title == "수정된 제목" and item.revision == 2 and item.updated_at == old_time
        assert session.scalar(select(func.count()).select_from(Content)) == count


def test_migration_matches_models_and_round_trip(migrated_env):
    config = make_alembic_config()
    with get_engine().connect() as connection:
        assert compare_metadata(MigrationContext.configure(connection), Base.metadata) == []
    command.downgrade(config, "0001")
    command.upgrade(config, "head")
    assert seed_development(get_engine()) == {"content_categories": 2, "contents": 2}


def test_list_count_and_page_use_one_statement(populated, client):
    statements = []

    def collect(connection, cursor, statement, params, context, executemany):
        statements.append(statement)

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", collect)
    try:
        assert client.get(PATH).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", collect)
    assert len(statements) == 1
    # Large guides belong to the detail endpoint, not the count/page materialization.
    assert "guide_steps" not in statements[0]


def test_content_responses_match_contract(populated, client):
    spec = json.loads(
        (Path(__file__).resolve().parents[1] / "contracts/openapi.draft.json").read_text(
            encoding="utf-8"
        )
    )
    for path in ["/api/v1/content-categories", PATH, PATH + "/{contentId}"]:
        response = client.get(path.replace("{contentId}", CONTENT_ID))
        schema = spec["paths"][path]["get"]["responses"]["200"]["content"]["application/json"][
            "schema"
        ]
        Draft202012Validator({**schema, "components": spec["components"]}).validate(response.json())


@pytest.mark.parametrize("title", ["<b>bad</b>", "bad\x01", "   "])
def test_invalid_stored_display_text_is_not_exposed(populated, client, title):
    with Session(get_engine()) as session, session.begin():
        session.get(Content, CONTENT_ID).title = title
    response = client.get(f"{PATH}/{CONTENT_ID}")
    assert_problem(response, status=500, code="INTERNAL_ERROR", instance=f"{PATH}/{CONTENT_ID}")


def test_stored_display_text_normalization(populated, client):
    with Session(get_engine()) as session, session.begin():
        session.get(Content, CONTENT_ID).title = "  나무  "
    assert client.get(f"{PATH}/{CONTENT_ID}").json()["title"] == "나무"


def test_display_text_rejects_nul_before_database():
    with pytest.raises(ValidationError):
        GuideStep.model_validate({"order": 1, "instruction": "bad\x00", "image": None})
