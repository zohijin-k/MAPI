"""Runs backup.sh against fake docker and osascript commands in a temporary home."""
import os
import plistlib
import subprocess
import tempfile
import time
import unittest
from datetime import date
from pathlib import Path

SCRIPT = Path(__file__).with_name("backup.sh")
TODAY = f"mapi-{date.today()}.dump"
DOCKER = """#!/bin/sh
case "$*" in
  "ps "*) [ -z "$OFF" ] || exit 1; echo db ;;
  *pg_dump*) [ -z "$BROKEN" ] || { printf half; exit 1; }; printf "%s" "$DATA" ;;
  *"pg_restore -f"*) cat >/dev/null; [ -z "$CORRUPT" ] ;;
  *"pg_restore -l"*) cat >/dev/null; echo "1; 0 0 TABLE DATA public ${TABLE:-observation} mapi" ;;
esac
"""


class BackupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.dir = self.home / "mapi-backups"
        self.bin = self.home / "bin"
        self.bin.mkdir()
        self.tool("docker", DOCKER)
        self.tool("osascript", '#!/bin/sh\necho x >>"$HOME/notified"\n')

    def tool(self, name, text):
        path = self.bin / name
        path.write_text(text)
        path.chmod(0o755)

    def run_script(self, command="run", **env):
        return subprocess.run(
            ["/bin/sh", SCRIPT, command], capture_output=True, text=True, timeout=30,
            env={"HOME": str(self.home), "PATH": f"{self.bin}:/usr/bin:/bin", "DATA": "x" * 100, **env})

    def dumps(self):
        return sorted(p.name for p in self.dir.glob("mapi-*.dump"))

    def old(self, name, size=100, days=1):
        self.dir.mkdir(exist_ok=True)
        path = self.dir / name
        path.write_text("y" * size)
        when = time.time() - days * 86400
        os.utime(path, (when, when))

    def notified(self):
        path = self.home / "notified"
        return len(path.read_text().split()) if path.exists() else 0

    def test_backs_up_once_a_day_and_keeps_files_private(self):
        self.assertEqual(self.run_script().returncode, 0)
        self.assertEqual(self.dumps(), [TODAY])
        self.assertEqual((self.dir / TODAY).stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.dir.stat().st_mode & 0o777, 0o700)
        self.run_script(DATA="z" * 100)
        self.assertEqual((self.dir / TODAY).read_text(), "x" * 100)
        self.run_script("now", DATA="z" * 100)
        self.assertEqual((self.dir / TODAY).read_text(), "z" * 100)

    def test_failures_leave_existing_backups_alone(self):
        self.old(TODAY, days=0)
        for env in ({"OFF": "1"}, {"BROKEN": "1"}, {"CORRUPT": "1"}, {"TABLE": "other"}):
            with self.subTest(env):
                self.assertEqual(self.run_script("now", **env).returncode, 1)
                self.assertEqual((self.dir / TODAY).read_text(), "y" * 100)
                self.assertEqual(list(self.dir.glob(".partial*")), [])
        self.assertEqual(self.notified(), 0)

    def test_notifies_once_after_two_days_without_a_backup(self):
        self.old("mapi-2020-01-01.dump", days=1)
        self.run_script(OFF="1")
        self.assertEqual(self.notified(), 0)
        for path in (self.dir / "mapi-2020-01-01.dump", self.dir / ".since"):
            os.utime(path, (time.time() - 3 * 86400,) * 2)
        self.run_script(OFF="1")
        self.run_script(OFF="1")
        self.assertEqual(self.notified(), 1)

    def test_alerts_through_the_app_and_falls_back_when_it_cannot(self):
        self.old("mapi-2020-01-01.dump", days=3)
        self.old(".since", days=3)
        contents = self.home / "Applications/MAPI.app/Contents"
        (contents / "MacOS").mkdir(parents=True)
        app = contents / "MacOS/MAPI"
        app.write_text('#!/bin/sh\nprintf "%s\\n" "$@" >>"$HOME/app"\nexit ${APP_EXIT:-0}\n')
        app.chmod(0o755)
        sent = self.home / "app"
        plist = contents / "Info.plist"
        # An older app without the option must not be started.
        for key, code, by_app, by_script in (("Old", "0", False, 1), ("MAPIBackupAlert", "0", True, 0),
                                             ("MAPIBackupAlert", "1", True, 1)):
            with self.subTest(key=key, code=code):
                plist.write_bytes(plistlib.dumps({key: True}))
                for path in (sent, self.home / "notified", self.dir / ".notified"):
                    path.unlink(missing_ok=True)
                self.run_script(OFF="1", APP_EXIT=code)
                self.assertEqual(sent.exists(), by_app)
                self.assertEqual(self.notified(), by_script)
                if by_app:
                    option, body = sent.read_text().splitlines()
                    self.assertEqual(option, "--backup-alert")
                    self.assertIn("이틀 넘게", body)

    def test_keeps_the_newest_thirty_and_never_touches_other_files(self):
        for day in range(1, 32):
            self.old(f"mapi-2020-01-{day:02}.dump")
        self.old("mapi-before-upgrade.dump")
        self.run_script()
        kept = self.dumps()
        self.assertIn("mapi-before-upgrade.dump", kept)
        self.assertEqual(len(kept), 31)
        self.assertNotIn("mapi-2020-01-02.dump", kept)
        self.assertIn("mapi-2020-01-03.dump", kept)

    def test_a_much_smaller_backup_deletes_nothing_and_warns(self):
        for day in range(1, 32):
            self.old(f"mapi-2020-01-{day:02}.dump", size=1000)
        self.assertEqual(self.run_script().returncode, 0)
        self.assertEqual(len(self.dumps()), 32)
        self.assertEqual(self.notified(), 1)


if __name__ == "__main__":
    unittest.main()
