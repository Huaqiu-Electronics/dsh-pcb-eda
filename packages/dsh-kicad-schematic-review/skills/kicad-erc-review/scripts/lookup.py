# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "keyring>=25,<26",
#   "pymysql[rsa]>=1.1.2,<2",
# ]
# ///

import argparse
import json
import os
import posixpath
import sys

import keyring
import pymysql
from pymysql.cursors import DictCursor


CREDENTIAL_SERVICE = "erc-check-datasheet"
CREDENTIAL_ACCOUNT = "mysql"
DEFAULT_CONTENT_TYPES = (4, 5, 6)


def connection_settings():
    fields = ("host", "port", "name", "user", "password")
    settings = {field: os.getenv(f"DATASHEET_DB_{field.upper()}") for field in fields}
    if all(value is None for value in settings.values()):
        credential = keyring.get_password(CREDENTIAL_SERVICE, CREDENTIAL_ACCOUNT)
        settings = json.loads(credential) if credential else {}
        if not isinstance(settings, dict):
            raise ValueError("Invalid saved MySQL connection settings.")

    if any(not settings.get(field) for field in ("host", "name", "user", "password")):
        raise ValueError(
            "Configure DATASHEET_DB_HOST, DATASHEET_DB_NAME, DATASHEET_DB_USER "
            "and DATASHEET_DB_PASSWORD, or add the system credential."
        )

    try:
        port = int(settings.get("port") or 3306)
        if not 1 <= port <= 65535:
            raise ValueError
    except (ValueError, TypeError):
        raise ValueError("DATASHEET_DB_PORT must be an integer from 1 to 65535.") from None

    return {
        "host": settings["host"],
        "port": port,
        "database": settings["name"],
        "user": settings["user"],
        "password": settings["password"],
        "charset": "utf8mb4",
        "cursorclass": DictCursor,
        "connect_timeout": 5,
        "read_timeout": 15,
        "write_timeout": 5,
    }


def image_link(cursor, url_hash, filename):
    try:
        cursor.execute(
            """
            SELECT image_link FROM mineru_images_upload
            WHERE url_hash = %s AND image_filename = %s LIMIT 1
            """,
            (url_hash, filename),
        )
        record = cursor.fetchone()
    except pymysql.MySQLError:
        return None
    return record["image_link"] if record else None


def lookup_sections(cursor, url, url_hash, content_types):
    if url is not None:
        cursor.execute(
            "SELECT url_hash FROM datasheet_process WHERE url = %s LIMIT 1",
            (url,),
        )
        record = cursor.fetchone()
        if not record or not record["url_hash"]:
            return {"status": "not_found", "reason": "url_not_indexed", "sections": {}}
        url_hash = record["url_hash"]

    sections = {}
    images = {}
    for content_type in content_types:
        cursor.execute(
            """
            SELECT page_no, reading_order, block_type, sub_block_type,
                   content, image_path, html
            FROM structured_datasheet
            WHERE datasheet = %s AND content_type = %s
            ORDER BY page_no, reading_order
            """,
            (url_hash, content_type),
        )
        blocks = []
        for row in cursor.fetchall():
            if row["page_no"] is None or row["reading_order"] is None or not row["block_type"]:
                continue
            block = {key: value for key, value in row.items() if value not in (None, "")}
            path = block.get("image_path")
            if path:
                filename = posixpath.basename(path.replace("\\", "/"))
                if filename and filename not in images:
                    images[filename] = image_link(cursor, url_hash, filename)
                if images.get(filename):
                    block["image"] = images[filename]
            blocks.append(block)
        sections[str(content_type)] = blocks

    if not any(sections.values()):
        return {"status": "not_found", "reason": "no_sections", "url_hash": url_hash, "sections": sections}
    return {"status": "ok", "url_hash": url_hash, "sections": sections}


def parse_args():
    parser = argparse.ArgumentParser(description="Look up parsed datasheet sections in MySQL.")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--url", help="Datasheet URL as stored in the source schematic")
    source.add_argument("--url-hash", help="Known document key in structured_datasheet")
    parser.add_argument(
        "--content-type",
        type=int,
        action="append",
        help="Section ID, repeatable. Defaults to 4 (ordering), 5 (pin configuration), 6 (pin description).",
    )
    args = parser.parse_args()
    if (args.url is not None and not args.url.strip()) or (
        args.url_hash is not None and not args.url_hash.strip()
    ):
        parser.error("The URL or document key must contain a value.")
    return args


def main():
    args = parse_args()
    url = args.url.strip() if args.url is not None else None
    url_hash = args.url_hash.strip() if args.url_hash is not None else None
    content_types = dict.fromkeys(args.content_type or DEFAULT_CONTENT_TYPES)
    try:
        settings = connection_settings()
    except keyring.errors.KeyringError:
        result = {"status": "error", "error": "System credential is unavailable. Use DATASHEET_DB_* settings."}
    except json.JSONDecodeError:
        result = {"status": "error", "error": "Invalid saved MySQL connection settings."}
    except ValueError as exc:
        result = {"status": "error", "error": str(exc)}
    else:
        try:
            with pymysql.connect(**settings) as connection, connection.cursor() as cursor:
                result = lookup_sections(cursor, url, url_hash, content_types)
        except pymysql.MySQLError as exc:
            result = {"status": "error", "error": "MySQL lookup failed."}
            if exc.args and isinstance(exc.args[0], int):
                result["mysql_code"] = exc.args[0]
    print(json.dumps(result, ensure_ascii=False))
    return {"ok": 0, "error": 1, "not_found": 3}[result["status"]]


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
