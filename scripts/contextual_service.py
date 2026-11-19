"""Authenticated loopback bridge: WAS -> all aligned pairs -> RAG -> WAS."""
import argparse
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import URLError

from scripts.contextual_pairs import build_pairs


def make_server(port, rag, token):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            status, result = 200, {}
            if self.path != '/analyze':
                status = 404
            elif not hmac.compare_digest(self.headers.get('Authorization', ''), f'Bearer {token}'):
                status = 401
            else:
                try:
                    size = int(self.headers.get('Content-Length', '0'))
                    if not 0 < size <= 1048576:
                        raise ValueError('Invalid body size')
                    query = build_pairs(json.loads(self.rfile.read(size)))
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
