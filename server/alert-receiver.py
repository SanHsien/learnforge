"""Record HTTPS alerts for disposable CI checks. Usage: alert-receiver.py DIRECTORY"""
import http.server
import pathlib
import ssl
import sys

directory = pathlib.Path(sys.argv[1])


class Receiver(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(min(int(self.headers.get('Content-Length', 0)), 1024)).decode('utf-8', 'replace')
        with (directory / 'received').open('a', encoding='utf-8') as log:
            log.write(f'{self.path} {body}\n')
        self.send_response(204)
        self.end_headers()

    def log_message(self, *_args):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Receiver)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.minimum_version = ssl.TLSVersion.TLSv1_2
context.load_cert_chain(directory / 'cert.pem', directory / 'key.pem')
# Handshake in the worker thread so one rejected client cannot stop the receiver.
server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
(directory / 'port').write_text(str(server.server_address[1]), encoding='ascii')
server.serve_forever()
