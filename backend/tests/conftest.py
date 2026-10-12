import os
import tempfile

# Must run before `app` is imported anywhere.
os.environ["WORKSPACE_DATABASE_URL"] = "sqlite://"
os.environ["WORKSPACE_PROJECTS_DIR"] = tempfile.mkdtemp(prefix="aw-projects-")
os.environ["WORKSPACE_COMMAND_TIMEOUT"] = "10"
