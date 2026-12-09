import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core import auth, institution
from app.main import create_app

PATH = "/api/v1/coach/public-reference/search"
ENV = "MALBOM_PUBLIC_REFERENCE_PILOT"


class ReferenceHTTPTest(unittest.TestCase):
    def setUp(self):
        self.token = "a" * 43
        self.addCleanup(patch.stopall)
        patch.dict("os.environ", {ENV: "1"}).start()
        self.client = TestClient(create_app())
        self.client.cookies.set(auth.COOKIE, self.token)
        self.headers = {"origin": "https://pilot.invalid", "x-csrf-token": self.token}

        @contextmanager
        def fake_transaction():
            yield object()

        # Exercise real ContractRoute and auth/CSRF branches; no DB or user fixtures.
        patch.object(auth, "transaction", fake_transaction).start()
        patch.object(
            auth, "session_record", return_value=SimpleNamespace(user_id="synthetic-account")
        ).start()
        patch.object(
            auth,
            "auth_settings",
            return_value=SimpleNamespace(allowed_origins=["https://pilot.invalid"]),
        ).start()
        patch.object(auth, "csrf_token", return_value=self.token).start()
        self.rate = patch.object(auth, "rate_limit").start()
        patch.object(auth, "refresh_idle").start()
        patch.object(institution, "check_device_session", return_value=None).start()

    def ask(self, question):
        return self.client.post(PATH, json={"question": question}, headers=self.headers)

    def test_dictionary_is_available_without_the_internal_pilot(self):
        with patch.dict("os.environ", {ENV: "0"}):
            self.client = TestClient(create_app())
            self.client.cookies.set(auth.COOKIE, self.token)
            r = self.ask("무지개는 어떻게 읽어요?")
            self.assertEqual(r.status_code, 200, r.text)
            result = r.json()
            self.assertEqual(result["status"], "answer")
            self.assertIn("무지개", result["message"])
            self.assertTrue(
                any("ParaWordNo=15401" in hit["citation"]["url"] for hit in result["hits"])
            )
            result = self.ask("표준 발음법 제11항").json()
            self.assertEqual(result["status"], "abstain")

    def test_spoken_phrase_comparison_through_the_public_api(self):
        result = self.ask("변경 확인을 변뎡 확인이라고 읽으면 틀린 거야?").json()
        self.assertEqual(result["status"], "answer")
        self.assertIn("변뎡", result["message"])
        self.assertTrue(any("ParaWordNo=14470" in hit["citation"]["url"] for hit in result["hits"]))

    def test_default_cloud_route_uses_the_rag_dictionary(self):
        from app.analysis import rag
        from app.coach import public_reference

        env = {ENV: "0", "ANALYSIS_RAG_ORIGIN": "http://rag:8102", "ANALYSIS_SERVICE_KEY": "test"}
        with patch.dict("os.environ", env), TestClient(rag.app) as service:
            self.client = TestClient(create_app())
            self.client.cookies.set(auth.COOKIE, self.token)

            def post(url, body):
                self.assertEqual(url, "http://rag:8102/reference")
                response = service.post(
                    "/reference", json=body, headers={"authorization": "Bearer test"}
                )
                response.raise_for_status()
                return response.json()

            with (
                patch.object(rag, "reference", public_reference.PublicReferenceSearch()),
                patch.object(public_reference, "post", post),
            ):
                result = self.ask("감자튀김은 어떻게 읽어요?").json()
                self.assertEqual(result["status"], "answer")
                self.assertIn("[감자튀김]", result["message"])
                for question, reading, provisions in (
                    ("꽃을 바구니에 담아요", "꼬츨 바구니에 다마요", {"제13항"}),
                    ("‘밭이 넓어요’는 어떻게 읽나요?", "바치 널버요", {"제17항", "제14항"}),
                    ("밥 먹어요", "밤 머거요", {"제18항", "제13항"}),
                    ("읽었어요", "일거써요", {"제14항", "제13항"}),
                ):
                    with self.subTest(question=question):
                        result = self.ask(question).json()
                        self.assertEqual(result["status"], "answer")
                        self.assertIn(f"[{reading}]", result["message"])
                        self.assertEqual(
                            {h["citation"]["section"] for h in result["hits"]}, provisions
                        )
                        for hit in result["hits"]:
                            self.assertIn("#a", hit["citation"]["url"])

    def test_quoted_clauses_keep_source_and_terms(self):
        for section in (9, 11, 12, 13, 14, 17, 18, 19, 20, 23, 29, 30):
            r = self.ask(f"표준 발음법 제{section}항")
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(r.headers["cache-control"], "no-store")
            result = r.json()
            self.assertEqual(result["status"], "answer")
            (hit,) = result["hits"]
            c = hit["citation"]
            self.assertEqual(c["doc_id"], f"KORNORMS-PRON-{section:02d}")
            self.assertEqual(c["section"], f"제{section}항")
            self.assertTrue(c["url_anchor"].startswith("https://korean.go.kr/"))
            self.assertTrue(c["quote"])
            self.assertFalse(c["fixture"])
            self.assertTrue(c["rights"]["citation_internal_pilot"])
            self.assertFalse(c["rights"]["retraining"])
            self.assertEqual(c["expert_review"], "not_reviewed")
            self.assertIn("내부", c["usage_notice"])
        self.rate.assert_called_with("member-write", "synthetic-account", 60)

    def test_unsupported_questions_abstain(self):
        for q in ("제99항", "제18항이면 진단할 수 있나요?", "  "):
            r = self.ask(q)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["status"], "abstain")
            self.assertEqual(r.json()["hits"], [])
            self.assertNotIn("quote", r.text)

    def test_schema_rejects_extra_input_without_echo(self):
        for url, payload in (
            (PATH, {"question": "제18항", "unexpectedMarker": "synthetic value"}),
            (PATH + "?unexpectedMarker=1", {"question": "제18항"}),
            (PATH, {"question": "가" * 301}),
            (PATH, {"question": 18}),
        ):
            r = self.client.post(url, json=payload, headers=self.headers)
            self.assertEqual(r.status_code, 422, r.text)
            self.assertNotIn("unexpectedMarker", r.text)
            self.assertNotIn("synthetic value", r.text)

    def test_requires_session_and_csrf(self):
        self.assertEqual(self.client.post(PATH, json={"question": "제18항"}).status_code, 403)
        self.client.cookies.clear()
        self.assertEqual(self.ask("제18항").status_code, 401)

    def test_eligible_data_is_required_at_startup(self):
        with patch(
            "malbom_coach_evidence.caregiver_reference.load_real_docs",
            side_effect=ValueError("invalid source data"),
        ):
            with self.assertRaisesRegex(ValueError, "invalid source data"):
                create_app()

    def test_unexpected_corpus_membership_fails_closed(self):
        from malbom_coach_evidence.caregiver_reference import load_real_docs

        docs = load_real_docs()
        with patch(
            "malbom_coach_evidence.caregiver_reference.load_real_docs", return_value=docs[:-1]
        ):
            with self.assertRaisesRegex(ValueError, "requires the 12 frozen provisions"):
                create_app()
