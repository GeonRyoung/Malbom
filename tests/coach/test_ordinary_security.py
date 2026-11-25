"""Behavioral regression for authorized test fixtures only."""

from app.coach import ordinary_pronunciation as ordinary
from app.core import auth
from app.core.config import get_settings
from app.db.learning import LearnerEvent
from tests.coach import test_http
from tests.coach.test_http import turn
from tests.coach.test_practical_probe import share

pilot = test_http.pilot


def test_minimal_ref_and_live_access(pilot, monkeypatch):
    clients, ids, model, _ = pilot
    monkeypatch.setenv("COACH_PRACTICAL_ENABLED", "true")
    get_settings.cache_clear()
    grant = share(clients, ids, "깃발", True)
    question = "그 소리로 짧은 예문을 알려 주세요."
    check = "저는 [긷빨]이라고 하는데 그것도 맞나요?"
    token_time = 100000
    monkeypatch.setattr(ordinary, "time", lambda: token_time)
    with auth.transaction() as db:
        prior_record = dict(db.get(LearnerEvent, grant["grantRef"]).data)
    checked = turn(clients, grant, question=check)
    assert checked.headers["cache-control"] == "no-store"
    ref = checked.json()["priorPronunciationRef"]
    assert checked.json()["reportedVariantAccepted"] == "긷빨"
    assert turn(clients, grant, question=question).json()["message"] == ordinary.CLARIFY_SOUND
    args = dict(question=question, priorPronunciationRef=ref)
    selected = turn(clients, grant, **args).json()
    assert "[긷빨]로" in selected["message"]
    assert (
        turn(
            clients,
            grant,
            question="뒤에 나온 소리로 짧은 예문을 알려 주세요.",
            priorPronunciationRef=selected["priorPronunciationRef"],
        ).json()["message"]
        == ordinary.CLARIFY_SOUND
    )
    assert turn(clients, grant, who="other", **args).status_code == 404
    assert turn(clients, grant, resultId=ids["difference1"], **args).status_code == 404
    assert (
        turn(
            clients,
            grant,
            question=question,
            priorPronunciationRef=ref[:-1] + ("0" if ref[-1] != "0" else "1"),
        ).json()["message"]
        == ordinary.CLARIFY_SOUND
    )
    assert (
        turn(
            clients, grant, question="국밥은 표준 발음이 뭐예요?", priorPronunciationRef=ref
        ).json()["status"]
        == "practical_clarify"
    )
    assert turn(clients, grant, question="표준 발음이 뭐예요? 장애도 진단해 주세요.").json() == {
        "status": "card_only"
    }
    with auth.transaction() as db:
        assert db.get(LearnerEvent, grant["grantRef"]).data == prior_record
    token_time += ordinary.REF_TTL
    assert turn(clients, grant, **args).json()["message"] == ordinary.CLARIFY_SOUND
    token_time -= ordinary.REF_TTL
    renewed = share(clients, ids, "깃발", True)
    assert turn(clients, grant, **args).status_code == 404
    assert turn(clients, renewed, **args).json()["message"] == ordinary.CLARIFY_SOUND
    fresh = turn(clients, renewed, question=check).json()["priorPronunciationRef"]
    assert turn(clients, renewed, who="staff", which="revoke").status_code == 204
    assert turn(clients, renewed, question=question, priorPronunciationRef=fresh).status_code == 404
    model.assert_not_called()
