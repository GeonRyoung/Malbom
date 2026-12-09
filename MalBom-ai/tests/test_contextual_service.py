import json
import threading
import unittest
from http.client import HTTPConnection
from io import BytesIO
from unittest.mock import patch

from scripts.contextual_pairs import build_pairs
from scripts.contextual_service import make_server
from scripts.therapist_adapter import CODE_TEXT, SCHEMA_VERSION


TOKEN = 'synthetic-token-for-tests-only-0000'
TARGET = '나무 아래'
MATCH = 'nn aa mm uu aa rr qq'
DIFFERENCE = 'nn aa mm oo aa rr qq'


def comparison_input(tokens, **extra):
    return dict(text=TARGET, referenceText=TARGET, modelVersion='synthetic-v1',
                observations=[{'token': t, 'confidence': 0.99} for t in tokens.split()],
                **extra)


class ContextualServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = make_server(0, 'http://127.0.0.1:1', TOKEN)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def request(self, data, *, path='/therapist-card', auth=f'Bearer {TOKEN}'):
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
        try:
            conn.request('POST', path, json.dumps(data), {'Authorization': auth})
            response = conn.getresponse()
            return response.status, response.getheader('Cache-Control'), json.loads(response.read())
        finally:
            conn.close()

    def test_real_alignment_matches_and_mismatches_both_abstain(self):
        for tokens, expected_ops in [(MATCH, {'match'}), (DIFFERENCE, {'match', 'substitution'}),
                                     ('', {'deletion'})]:
            with self.subTest(tokens=tokens), patch(
                'scripts.contextual_service.build_pairs', wraps=build_pairs
            ) as compare, patch('scripts.contextual_service.urlopen') as rag:
                data = comparison_input(tokens, referenceSource='confirmed_transcript')
                self.assertEqual({p['operation'] for p in build_pairs(data)['pairs']}, expected_ops)
                self.assertEqual(self.request(dict(utterance_id='demo-01', comparison_input=data)),
                                 (200, 'no-store', {
                                     'schema_version': SCHEMA_VERSION, 'utterance_id': 'demo-01',
                                     'code': 'REVIEW_REQUIRED', 'message': CODE_TEXT['REVIEW_REQUIRED'],
                                     'syllables': [],
                                 }))
                compare.assert_called_once_with(data)
                rag.assert_not_called()

    def test_http_cannot_claim_validated_report(self):
        payload = dict(utterance_id='demo-02', comparison_input=comparison_input(DIFFERENCE))
        claim = dict(assessment_source='validated_comparison', assessment='difference',
                     differences=[dict(utterance_id='demo-02', target_char_index=1,
                                       target_syllable='무')])
        self.assertEqual(self.request(dict(payload, **claim))[0], 422)
        payload['comparison_input'].update(claim)
        self.assertEqual(self.request(payload)[2]['code'], 'REVIEW_REQUIRED')

    def test_auth_and_invalid_input(self):
        data = dict(utterance_id='demo-03', comparison_input=comparison_input(MATCH))
        with patch('scripts.contextual_service.build_pairs') as compare:
            self.assertEqual(self.request(data, auth='')[0], 401)
            self.assertEqual(self.request(data, auth='Bearer incorrect')[0], 401)
            compare.assert_not_called()
        for invalid in [[], {}, dict(data, utterance_id='not opaque'),
                        dict(data, comparison_input=comparison_input('invalid-phone'))]:
            with self.subTest(invalid=invalid):
                self.assertEqual(self.request(invalid),
                                 (422, 'no-store', {'error': 'invalid_input_or_result'}))

    def test_legacy_analyze_returns_rag_body_unchanged(self):
        data = comparison_input(DIFFERENCE)
        with patch('scripts.contextual_service.urlopen', return_value=BytesIO(b'{"status":"ok"}')) as rag:
            self.assertEqual(self.request(data, path='/analyze'), (200, None, {'status': 'ok'}))
            request, = rag.call_args.args
            self.assertEqual(request.full_url, 'http://127.0.0.1:1/review')
            self.assertEqual(json.loads(request.data), build_pairs(data))
