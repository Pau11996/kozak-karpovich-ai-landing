"""Serve the public landing page and record project enquiries in a private SQLite file."""
import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from mimetypes import guess_type
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
TOPICS = {
    "Хочу обсудить задачу", "Аудит процесса", "Пилот на данных",
    "Поиск по знаниям", "Документы и таблицы", "Агенты и интеграции",
    "Развёртывание", "Обучение и поддержка",
}
CONTACT_ERROR = "Укажите email, телефон с кодом или Telegram в формате @username."


def clean_lead(data):
    if not isinstance(data, dict):
        raise ValueError("Неверный формат заявки.")
    fields = {}
    for key, limit in (("name", 100), ("company", 160), ("contact", 180), ("topic", 100), ("details", 4000), ("requestId", 32)):
        value = data.get(key, "")
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError("Проверьте длину и формат полей.")
        fields[key] = value.strip()
    if not fields["name"] or not fields["details"]:
        raise ValueError("Укажите имя и опишите задачу.")
    contact = fields["contact"]
    is_email = re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", contact)
    is_telegram = re.fullmatch(r"@[A-Za-z0-9_]{5,32}", contact)
    is_phone = re.fullmatch(r"\+?[\d\s()\-]+", contact) and 7 <= sum(c.isdigit() for c in contact) <= 15
    if not (is_email or is_telegram or is_phone):
        raise ValueError(CONTACT_ERROR)
    if fields["topic"] not in TOPICS or data.get("consent") != "yes":
        raise ValueError("Выберите тему и подтвердите согласие на обработку заявки.")
    if not re.fullmatch(r"[a-f0-9]{32}", fields["requestId"]):
        raise ValueError("Обновите страницу и повторите отправку.")
    return fields


def prepare_database(path):
    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    with sqlite3.connect(path) as connection:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS leads (
                id INTEGER PRIMARY KEY,
                request_key TEXT NOT NULL UNIQUE,
                created_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                name TEXT NOT NULL, company TEXT NOT NULL, contact TEXT NOT NULL,
                topic TEXT NOT NULL, details TEXT NOT NULL, consent INTEGER NOT NULL
            )
        """)


class LandingRequest(BaseHTTPRequestHandler):
    def respond(self, status, content, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if mime.startswith("application/json"):
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def json_response(self, status, payload):
        self.respond(status, json.dumps(payload, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        relative = "index.html" if path == "/" else path.lstrip("/")
        target = (PUBLIC / relative).resolve()
        if not target.is_relative_to(PUBLIC) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        mime = guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix == ".js":
            mime = "text/javascript"
        if mime.startswith("text/"):
            mime += "; charset=utf-8"
        self.respond(HTTPStatus.OK, target.read_bytes(), mime)

    do_HEAD = do_GET

    def do_POST(self):
        if urlsplit(self.path).path != "/api/leads":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if self.headers.get_content_type() != "application/json":
            self.json_response(415, {"error":"Требуется JSON."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 32768:
            self.json_response(400, {"error":"Не удалось прочитать заявку. Проверьте объём текста."})
            return
        try:
            fields = clean_lead(json.loads(self.rfile.read(length)))
        except (ValueError, UnicodeError) as error:
            message = str(error) if type(error) is ValueError else "Не удалось прочитать данные заявки."
            self.json_response(400, {"error":message})
            return
        try:
            with sqlite3.connect(self.server.database) as connection:
                connection.execute("""
                    INSERT INTO leads (request_key, name, company, contact, topic, details, consent)
                    VALUES (:requestId, :name, :company, :contact, :topic, :details, 1)
                    ON CONFLICT(request_key) DO NOTHING
                """, fields)
                lead_id = connection.execute(
                    "SELECT id FROM leads WHERE request_key = ?", (fields["requestId"],)
                ).fetchone()[0]
        except sqlite3.Error:
            self.json_response(503, {"error":"Сохранение временно недоступно. Повторите отправку позже."})
            return
        self.json_response(200, {"reference":f"KK-{lead_id:05d}"})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8126)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--database", type=Path, default=ROOT / "var" / "leads.sqlite3")
    args = parser.parse_args()
    database = args.database.expanduser().resolve()
    if database.is_relative_to(PUBLIC):
        parser.error("Choose a database path outside the public directory.")
    os.umask(0o077)
    prepare_database(database)
    with ThreadingHTTPServer((args.bind, args.port), LandingRequest) as server:
        server.database = database
        print(f"Лендинг: http://{args.bind}:{args.port}/", flush=True)
        server.serve_forever()
