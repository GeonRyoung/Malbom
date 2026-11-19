"""Serve whole-utterance pair review on loopback."""
import argparse
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from scripts.contextual_review import load_index, review_all


def make_server(port, token, experimental=False):
    index = load_index(experimental)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            status, result = 200, {}
            if self.path != '/review':
                status = 404
            elif not hmac.compare_digest(self.headers.get('Authorization', ''), f'Bearer {token}'):
                status = 401
            else:
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if not 0 < size <= 1048576:
                        raise ValueError('Invalid body size')
                    result = review_all(json.loads(self.rfile.read(size)), index, experimental)
                except (ValueError, KeyError, TypeError, IndexError, AttributeError):
                    status, result = 422, {'error': 'invalid_input'}
            body = json.dumps(result, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return ThreadingHTTPServer(('127.0.0.1', port), Handler)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8102)
    parser.add_argument('--experimental-drafts', action='store_true')
    args = parser.parse_args()
    token = os.environ.get('MALBOM_ANALYSIS_TOKEN', '')
    if len(token) < 32:
        parser.error('MALBOM_ANALYSIS_TOKEN must contain at least 32 characters')
    with make_server(args.port, token, args.experimental_drafts) as server:
        server.serve_forever()
