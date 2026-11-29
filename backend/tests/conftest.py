"""Keep test runs away from the real UI-saved settings file."""

import os
import tempfile

# Must be set before `app.config`/`app.services.runtime_settings` are imported
# by any test module, so the persistence tests write to a throwaway directory.
os.environ.setdefault(
    "RAGFLOW_RUNTIME_SETTINGS",
    os.path.join(tempfile.mkdtemp(prefix="ragflow-test-settings-"), "settings.json"),
)
