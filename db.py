"""
Database layer for Whiteboard App using Python built-in sqlite3.
Stores board metadata, canvas JSON data, background colors, and timestamps.
"""

import os
import json
import time
import sqlite3
from typing import List, Dict, Optional, Any

DB_PATH = os.environ.get(
    "WHITEBOARD_DB_PATH",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "whiteboard.db")
)
# Ensure database directory exists if custom path is configured
os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)


class DuplicateBoardNameError(ValueError):
    """Raised when attempting to create or rename a board to an existing board name."""


def _normalize_board_name(name: Optional[str], fallback: str = "") -> str:
    """Trim whitespace from a board name, returning fallback if empty."""
    cleaned = (name or "").strip()
    return cleaned if cleaned else fallback


def _deduplicate_existing_board_names(cursor: sqlite3.Cursor) -> None:
    """Ensure any pre-existing duplicate board names are disambiguated before indexing."""
    cursor.execute("SELECT id, name FROM boards ORDER BY created_at ASC, id ASC;")
    rows = cursor.fetchall()
    seen_names = set()

    for row in rows:
        base_name = _normalize_board_name(row["name"], "Untitled Board")
        candidate = base_name
        suffix = 2
        while candidate.lower() in seen_names:
            candidate = f"{base_name} ({suffix})"
            suffix += 1
        seen_names.add(candidate.lower())

        if candidate != row["name"]:
            cursor.execute("UPDATE boards SET name = ? WHERE id = ?;", (candidate, row["id"]))


def get_connection() -> sqlite3.Connection:
    """Return a connection with Row factory enabled."""
    if os.path.isdir(DB_PATH):
        raise RuntimeError(
            f"Database path '{DB_PATH}' is a directory, not a file. "
            "If using Docker bind mounts, create the file before running (e.g. 'touch whiteboard.db' on Linux/macOS "
            "or 'type nul > whiteboard.db' on Windows) so Docker does not auto-create it as a directory."
        )
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    """Initialize SQLite tables and ensure a default board exists."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS boards (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                data TEXT NOT NULL,
                bg_color TEXT NOT NULL DEFAULT '#f8fafc',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS board_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                board_id TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                data TEXT NOT NULL,
                bg_color TEXT NOT NULL DEFAULT '#f8fafc',
                object_count INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );
        """)
        cursor.execute("""
            CREATE INDEX IF NOT EXISTS idx_board_versions_board_id
            ON board_versions (board_id, id DESC);
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS board_comments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                board_id TEXT NOT NULL,
                author TEXT NOT NULL,
                author_color TEXT NOT NULL DEFAULT '#3b82f6',
                author_role TEXT NOT NULL DEFAULT 'guest',
                content TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
        """)
        cursor.execute("""
            CREATE INDEX IF NOT EXISTS idx_board_comments_board_id
            ON board_comments (board_id, id ASC);
        """)
        conn.commit()

        # Check if table is empty, if so create initial default board
        cursor.execute("SELECT COUNT(*) AS count FROM boards;")
        count = cursor.fetchone()["count"]
        if count == 0:
            now = int(time.time())
            default_data = json.dumps({"version": "5.3.0", "objects": []})
            cursor.execute("""
                INSERT INTO boards (id, name, data, bg_color, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?);
            """, ("board_main", "Main Board", default_data, "#f8fafc", now, now))
            conn.commit()

        # Enforce case-insensitive unique board names, migrating legacy duplicates first
        cursor.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_boards_unique_name';"
        )
        if not cursor.fetchone():
            _deduplicate_existing_board_names(cursor)
            cursor.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS idx_boards_unique_name
                ON boards (LOWER(TRIM(name)));
            """)
            conn.commit()


def list_boards() -> List[Dict[str, Any]]:
    """Return all boards summary (excluding heavy canvas json) sorted by updated_at desc."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, name, data, bg_color, created_at, updated_at
            FROM boards
            ORDER BY updated_at DESC;
        """)
        rows = cursor.fetchall()
        boards = []
        for row in rows:
            obj_count = 0
            try:
                parsed = json.loads(row["data"])
                if isinstance(parsed, dict) and isinstance(parsed.get("objects"), list):
                    obj_count = len(parsed["objects"])
            except Exception:
                pass

            boards.append({
                "id": row["id"],
                "name": row["name"],
                "bg_color": row["bg_color"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "object_count": obj_count
            })
        return boards


def get_board(board_id: str) -> Optional[Dict[str, Any]]:
    """Return full board record including canvas JSON data."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, name, data, bg_color, created_at, updated_at
            FROM boards
            WHERE id = ?;
        """, (board_id,))
        row = cursor.fetchone()
        if not row:
            return None

        obj_count = 0
        try:
            parsed = json.loads(row["data"])
            if isinstance(parsed, dict) and isinstance(parsed.get("objects"), list):
                obj_count = len(parsed["objects"])
        except Exception:
            pass

        return {
            "id": row["id"],
            "name": row["name"],
            "data": row["data"],
            "bg_color": row["bg_color"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "object_count": obj_count
        }


def _name_exists_with_cursor(
    cursor: sqlite3.Cursor,
    name: str,
    exclude_board_id: Optional[str] = None
) -> bool:
    """Return True if another board already uses the same trimmed case-insensitive name."""
    if exclude_board_id:
        cursor.execute(
            "SELECT 1 FROM boards WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ? LIMIT 1;",
            (name, exclude_board_id)
        )
    else:
        cursor.execute(
            "SELECT 1 FROM boards WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1;",
            (name,)
        )
    return cursor.fetchone() is not None


def board_name_exists(name: str, exclude_board_id: Optional[str] = None) -> bool:
    """Check whether a board with the given name (case-insensitive) already exists."""
    init_db()
    clean_name = _normalize_board_name(name)
    if not clean_name:
        return False
    with get_connection() as conn:
        cursor = conn.cursor()
        return _name_exists_with_cursor(cursor, clean_name, exclude_board_id=exclude_board_id)


def _resolve_unique_board_name(cursor: sqlite3.Cursor, base_name: str) -> str:
    """Return base_name if available, otherwise base_name (2), (3), etc."""
    candidate = base_name
    suffix = 2
    while _name_exists_with_cursor(cursor, candidate):
        candidate = f"{base_name} ({suffix})"
        suffix += 1
    return candidate


def create_board(
    name: str = "New Board",
    bg_color: str = "#f8fafc",
    data: Optional[str] = None,
    ensure_unique: bool = False
) -> Dict[str, Any]:
    """Create a new board in SQLite, enforcing unique board names."""
    init_db()
    board_id = f"board_{int(time.time())}_{os.urandom(3).hex()}"
    now = int(time.time())
    if not data:
        data = json.dumps({"version": "5.3.0", "objects": []})

    clean_name = _normalize_board_name(name, "Untitled Board")

    with get_connection() as conn:
        cursor = conn.cursor()
        if ensure_unique:
            clean_name = _resolve_unique_board_name(cursor, clean_name)
        elif _name_exists_with_cursor(cursor, clean_name):
            raise DuplicateBoardNameError(f'A board named "{clean_name}" already exists')

        try:
            cursor.execute("""
                INSERT INTO boards (id, name, data, bg_color, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?);
            """, (board_id, clean_name, data, bg_color, now, now))
            conn.commit()
        except sqlite3.IntegrityError as exc:
            raise DuplicateBoardNameError(f'A board named "{clean_name}" already exists') from exc

    return {
        "id": board_id,
        "name": clean_name,
        "bg_color": bg_color,
        "created_at": now,
        "updated_at": now,
        "object_count": 0
    }


def update_board(board_id: str, data: Optional[str] = None, bg_color: Optional[str] = None, name: Optional[str] = None) -> bool:
    """Update board data, background color and/or name."""
    init_db()
    now = int(time.time())
    updates = ["updated_at = ?"]
    params = [now]

    if data is not None:
        updates.append("data = ?")
        params.append(data)
    if bg_color is not None:
        updates.append("bg_color = ?")
        params.append(bg_color)
    clean_name: Optional[str] = None
    if name is not None:
        clean_name = _normalize_board_name(name)
        if not clean_name:
            raise ValueError("Board name cannot be empty")
        updates.append("name = ?")
        params.append(clean_name)

    params.append(board_id)
    sql = f"UPDATE boards SET {', '.join(updates)} WHERE id = ?;"

    with get_connection() as conn:
        cursor = conn.cursor()
        if clean_name is not None and _name_exists_with_cursor(cursor, clean_name, exclude_board_id=board_id):
            raise DuplicateBoardNameError(f'A board named "{clean_name}" already exists')
        try:
            cursor.execute(sql, tuple(params))
            conn.commit()
        except sqlite3.IntegrityError as exc:
            raise DuplicateBoardNameError(f'A board named "{clean_name}" already exists') from exc
        return cursor.rowcount > 0


def rename_board(board_id: str, new_name: str) -> bool:
    """Rename a board in SQLite."""
    return update_board(board_id, name=new_name)


def delete_board(board_id: str) -> bool:
    """Delete a board. Fails if only 1 board exists."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) AS count FROM boards;")
        count = cursor.fetchone()["count"]
        if count <= 1:
            return False

        cursor.execute("DELETE FROM boards WHERE id = ?;", (board_id,))
        deleted = cursor.rowcount > 0
        cursor.execute("DELETE FROM board_versions WHERE board_id = ?;", (board_id,))
        cursor.execute("DELETE FROM board_comments WHERE board_id = ?;", (board_id,))
        conn.commit()
        return deleted


def _count_objects_in_data(raw_data: str) -> int:
    """Count top-level objects in serialized Fabric/board JSON."""
    try:
        parsed = json.loads(raw_data)
        if isinstance(parsed, dict) and isinstance(parsed.get("objects"), list):
            return len(parsed["objects"])
    except Exception:
        pass
    return 0


def create_board_version(
    board_id: str,
    data: str,
    bg_color: str = "#f8fafc",
    label: str = "",
    max_versions: int = 30
) -> Dict[str, Any]:
    """Save a snapshot of a board to board_versions, pruning older snapshots beyond max_versions."""
    init_db()
    now = int(time.time())
    clean_label = (label or "").strip()[:120]
    obj_count = _count_objects_in_data(data)

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO board_versions (board_id, label, data, bg_color, object_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?);
        """, (board_id, clean_label, data, bg_color, obj_count, now))
        version_id = cursor.lastrowid

        # Prune oldest snapshots beyond max_versions for this board
        cursor.execute("""
            DELETE FROM board_versions
            WHERE board_id = ? AND id NOT IN (
                SELECT id FROM board_versions
                WHERE board_id = ?
                ORDER BY id DESC
                LIMIT ?
            );
        """, (board_id, board_id, max_versions))
        conn.commit()

    return {
        "id": version_id,
        "board_id": board_id,
        "label": clean_label,
        "bg_color": bg_color,
        "object_count": obj_count,
        "created_at": now
    }


def list_board_versions(board_id: str, limit: int = 30) -> List[Dict[str, Any]]:
    """Return lightweight metadata for saved versions of a board (newest first)."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, board_id, label, bg_color, object_count, created_at
            FROM board_versions
            WHERE board_id = ?
            ORDER BY id DESC
            LIMIT ?;
        """, (board_id, limit))
        return [
            {
                "id": row["id"],
                "board_id": row["board_id"],
                "label": row["label"],
                "bg_color": row["bg_color"],
                "object_count": row["object_count"],
                "created_at": row["created_at"]
            }
            for row in cursor.fetchall()
        ]


def get_board_version(board_id: str, version_id: int) -> Optional[Dict[str, Any]]:
    """Fetch a single board version snapshot including its canvas JSON data."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, board_id, label, data, bg_color, object_count, created_at
            FROM board_versions
            WHERE board_id = ? AND id = ?;
        """, (board_id, version_id))
        row = cursor.fetchone()
        if not row:
            return None
        return {
            "id": row["id"],
            "board_id": row["board_id"],
            "label": row["label"],
            "data": row["data"],
            "bg_color": row["bg_color"],
            "object_count": row["object_count"],
            "created_at": row["created_at"]
        }


def list_board_comments(board_id: str, limit: int = 200) -> List[Dict[str, Any]]:
    """Return comments for a board ordered oldest-to-newest."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, board_id, author, author_color, author_role, content, created_at
            FROM board_comments
            WHERE board_id = ?
            ORDER BY id ASC
            LIMIT ?;
        """, (board_id, limit))
        return [
            {
                "id": row["id"],
                "board_id": row["board_id"],
                "author": row["author"],
                "author_color": row["author_color"],
                "author_role": row["author_role"],
                "content": row["content"],
                "created_at": row["created_at"]
            }
            for row in cursor.fetchall()
        ]


def create_board_comment(
    board_id: str,
    author: str,
    content: str,
    author_color: str = "#3b82f6",
    author_role: str = "guest"
) -> Dict[str, Any]:
    """Create a new comment on a board."""
    init_db()
    clean_content = (content or "").strip()
    if not clean_content:
        raise ValueError("Comment cannot be empty")
    if len(clean_content) > 1000:
        clean_content = clean_content[:1000]

    clean_author = (author or "").strip()[:60] or "Viewer"
    clean_color = (author_color or "").strip()[:20] or "#3b82f6"
    clean_role = "master" if author_role == "master" else "guest"
    now = int(time.time())

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO board_comments (board_id, author, author_color, author_role, content, created_at)
            VALUES (?, ?, ?, ?, ?, ?);
        """, (board_id, clean_author, clean_color, clean_role, clean_content, now))
        comment_id = cursor.lastrowid
        conn.commit()

    return {
        "id": comment_id,
        "board_id": board_id,
        "author": clean_author,
        "author_color": clean_color,
        "author_role": clean_role,
        "content": clean_content,
        "created_at": now
    }


def delete_board_comment(board_id: str, comment_id: int) -> bool:
    """Delete a comment belonging to a board."""
    init_db()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "DELETE FROM board_comments WHERE board_id = ? AND id = ?;",
            (board_id, comment_id)
        )
        conn.commit()
        return cursor.rowcount > 0
