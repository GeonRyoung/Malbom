"""Authenticated contextual comparison bridge and fixed therapist cards."""
import argparse
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import URLError

from scripts.contextual_pairs import build_pairs
from scripts.therapist_adapter import card_from_contextual_comparison


def make_server(port, rag, token):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            status, result = 200, {}
            if self.path not in {'/analyze', '/therapist-card'}:
                status = 404
            elif not hmac.compare_digest(
                self.headers.get('Authorization', '').encode('utf-8'), f'Bearer {token}'.encode('utf-8')
            ):
                status = 401
            else:
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if not 0 < size <= 1048576:
                        raise ValueError('Invalid body size')
                    data = json.loads(self.rfile.read(size))
                    if not isinstance(data, dict):
                        raise ValueError('Object body required')
                    if self.path == '/therapist-card':
                        if set(data) != {'utterance_id', 'comparison_input'} or not isinstance(
                            data['comparison_input'], dict
                        ):
                            raise ValueError('Invalid card request')
                        # Do not trust validation, assessment, or candidate positions from HTTP.
                        comparison = build_pairs(data['comparison_input'])
                        result = card_from_contextual_comparison(data['utterance_id'], comparison)
                    else:
                        query = build_pairs(data)
                        req = Request(rag + '/review', data=json.dumps(query).encode(),
                                      headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {token}'})
                        with urlopen(req, timeout=8) as response:
                            body = response.read(8 * 1024 * 1024 + 1)
                            if len(body) > 8 * 1024 * 1024:
                                raise ValueError('Oversized RAG response')
                            result = json.loads(body)
                except (ValueError, KeyError, TypeError):
                    status, result = 422, {'error': 'invalid_input_or_result'}
                except (URLError, OSError):
                    status, result = 502, {'error': 'rag_unavailable'}
            body = json.dumps(result, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            if self.path == '/therapist-card':
                self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return ThreadingHTTPServer(('127.0.0.1', port), Handler)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8101)
    parser.add_argument('--rag', default='http://127.0.0.1:8102')
    args = parser.parse_args()
    token = os.environ.get('MALBOM_ANALYSIS_TOKEN', '')
    if len(token) < 32:
        parser.error('MALBOM_ANALYSIS_TOKEN must contain at least 32 characters')
    with make_server(args.port, args.rag.rstrip('/'), token) as server:
        server.serve_forever()
