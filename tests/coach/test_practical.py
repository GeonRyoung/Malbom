from app.coach import caregiver_practical, evidence
from app.core.config import Settings, get_settings
from tests.coach import test_http
from tests.coach.test_http import PREFIX, grants, publish, review, scopes, turn
from tests.coach.test_practical_probe import retarget, share

pilot = test_http.pilot

QUESTION = "이렇게 발음했는데 집에서 어떻게 들려주죠?"


def switch(monkeypatch, enabled):
    monkeypatch.setenv("COACH_PRACTICAL_ENABLED", str(enabled).lower())
    get_settings.cache_clear()


def test_dual_gates_no_leak_and_no_selector(pilot, monkeypatch):
    clients, ids, selector, _ = pilot
    assert Settings.model_fields["coach_practical_enabled"].default is False
    assert Settings.model_fields["coach_enabled"].default is False
    assert Settings.model_fields["coach_ollama_enabled"].default is False
    switch(monkeypatch, False)
    grant = share(clients, ids, "햇살", False)
    assert turn(clients, grant, question=QUESTION).json() == {"status": "card_only"}
    current = review(clients, ids["difference0"])
    body = {
        **scopes(current["slice"]),
        "recipientRef": current["recipients"][0]["ref"],
        "evidenceRefs": [],
        "practicalTarget": "햇살",
    }
    assert clients["staff"].post(PREFIX + "/shares", json=body).status_code == 404
    switch(monkeypatch, True)
    reply = turn(clients, grant, question=QUESTION).json()
    assert reply == {"status": "practical_clarify", "message": caregiver_practical.CLARIFY}
    assert "햇살" not in str(reply)
    assert (
        clients["staff"]
        .post(PREFIX + "/shares", json={**body, "practicalTarget": "국밥"})
        .status_code
        == 404
    )
    assert clients["parent"].post(PREFIX + "/shares", json=body).status_code == 404
    approved = share(clients, ids, "햇살", True)
    assert turn(clients, grant, question=QUESTION).status_code == 404
    assert turn(clients, approved, who="other", question=QUESTION).status_code == 404
    assert turn(clients, approved, revision="0" * 32, question=QUESTION).status_code == 404
    assert turn(clients, approved, question=QUESTION, practicalTarget="국밥").status_code == 422
    assert turn(clients, approved, which="detail").json() == {"status": "card_only"}
    assert turn(clients, approved, question=QUESTION + " 치료는 몇 번?").json() == {
        "status": "card_only"
    }
    # Neither release lookup nor the model should even be invoked for this route.
    with monkeypatch.context() as m:

        def unexpected(*args):
            raise AssertionError("private evidence/model invocation")

        m.setattr(evidence, "evidence_for", unexpected)
        m.setattr(evidence, "selector", unexpected)
        response = turn(
            clients, approved, question="[누출금지]라고 했어요. 집에서 어떻게 들려주죠?"
        )
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["pronunciations"] == ["해쌀", "핻쌀"]
        assert "누출금지" not in response.text
    # Version bump invalidates prior whole-word opt-in until fresh therapist approval.
    with monkeypatch.context() as m:
        m.setattr(caregiver_practical, "VERSION", "future")
        assert turn(clients, approved, question=QUESTION).json()["status"] == "practical_clarify"
    switch(monkeypatch, False)
    assert turn(clients, approved, question=QUESTION).json() == {"status": "card_only"}
    selector.assert_not_called()


def test_revocation_during_render(pilot, monkeypatch):
    clients, ids, selector, _ = pilot
    switch(monkeypatch, True)
    grant = share(clients, ids, "국밥", True)
    render = caregiver_practical.render

    def revoke(*args):
        assert turn(clients, grant, which="revoke", who="staff").status_code == 204
        return render(*args)

    monkeypatch.setattr(caregiver_practical, "render", revoke)
    assert turn(clients, grant, question=QUESTION).status_code == 404
    selector.assert_not_called()


def test_review_required_stays_card_only(pilot, monkeypatch):
    clients, ids, selector, _ = pilot
    switch(monkeypatch, True)
    retarget(ids, "국밥")
    current = review(clients, ids["unassessable0"])
    assert current["slice"]["card"]["code"] == "REVIEW_REQUIRED"
    assert publish(clients, current, []).status_code == 204
    (grant,) = grants(clients["parent"])
    assert turn(clients, grant, question=QUESTION).json() == {"status": "card_only"}
    selector.assert_not_called()
