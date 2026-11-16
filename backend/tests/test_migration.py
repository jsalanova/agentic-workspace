import sqlite3

from sqlalchemy import create_engine, inspect

from app.core.database import migrate_epic_naming

OLD = """
CREATE TABLE projects (id INTEGER PRIMARY KEY);
CREATE TABLE epics (id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), title TEXT);
CREATE INDEX ix_epics_project_id ON epics (project_id);
CREATE TABLE tasks (id INTEGER PRIMARY KEY, epic_id INTEGER REFERENCES epics(id), title TEXT);
CREATE INDEX ix_tasks_epic_id ON tasks (epic_id);
CREATE TABLE task_notes (id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id), content TEXT);
CREATE TABLE command_runs (id INTEGER PRIMARY KEY, epic_id INTEGER, task_id INTEGER);
INSERT INTO projects VALUES (1);
INSERT INTO epics VALUES (7, 1, 'the epic');
INSERT INTO tasks VALUES (3, 7, 'the task');
INSERT INTO task_notes VALUES (1, 3, 'note');
INSERT INTO command_runs VALUES (1, 7, 3);
"""


def test_old_database_is_renamed_keeping_data(tmp_path):
    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.executescript(OLD)
    con.close()
    eng = create_engine(f"sqlite:///{path}")

    assert migrate_epic_naming(eng) is True
    insp = inspect(eng)
    assert {"tasks", "subtasks", "subtask_notes"} <= set(insp.get_table_names())
    assert "epics" not in insp.get_table_names()
    assert {c["name"] for c in insp.get_columns("subtasks")} == {"id", "task_id", "title"}
    assert {c["name"] for c in insp.get_columns("command_runs")} == {"id", "task_id", "subtask_id"}
    with eng.connect() as c:
        rows = c.exec_driver_sql("SELECT s.title, t.title FROM subtasks s JOIN tasks t ON t.id = s.task_id").all()
    assert rows == [("the task", "the epic")]
    assert (tmp_path / "old.db.pre-rename").exists()
    assert migrate_epic_naming(eng) is False  # idempotent


def test_init_db_adds_new_indexed_column_to_existing_table(tmp_path):
    from app.core import database

    eng = create_engine(f"sqlite:///{tmp_path / 'cur.db'}")
    with eng.begin() as c:  # a `tasks` table from before epic_id existed
        c.exec_driver_sql("CREATE TABLE projects (id INTEGER PRIMARY KEY)")
        c.exec_driver_sql("CREATE TABLE subtasks (id INTEGER PRIMARY KEY)")
        c.exec_driver_sql("CREATE TABLE tasks (id INTEGER PRIMARY KEY, project_id INTEGER, title VARCHAR(300))")
    old, database.engine = database.engine, eng
    try:
        database.init_db()
    finally:
        database.engine = old
    assert "epic_id" in {c["name"] for c in inspect(eng).get_columns("tasks")}
