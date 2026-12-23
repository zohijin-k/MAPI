import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import probe_watch as watch


class ProbeTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.w = watch.Watch("stepnav", self.root)
        self.child = Mock()
        self.child.poll.return_value = None
        self.stop = Mock()
        self.stop.wait.return_value = self.stop.is_set.return_value = False
        self.down = {18701}
        self.patch("listening").side_effect = lambda port: port not in self.down
        self.conn = self.patch("http.client.HTTPConnection").return_value
        response = self.conn.getresponse.return_value
        response.status = 200
        self.data = {"paused": False, "services": [
            {"state": "ACTIVE", "automatic": True, "project":
             {"origin": f"http://127.0.0.1:{port}", "environment": "Local"}}
            for port in watch.PORTS["stepnav"]]}
        response.read.side_effect = lambda *_: json.dumps(self.data)

    def patch(self, attr):
        patcher = patch("probe_watch." + attr)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def ticks(self, count):
        for _ in range(count):
            self.w.tick(self.child, self.stop)
        return self.w.state

    def test_only_the_same_port_three_times_and_verify(self):
        self.ticks(2)
        self.down = {18704}
        self.assertEqual(self.ticks(2), "SUSPECT")
        self.child.restart.assert_not_called()
        self.child.restart.side_effect = lambda *_: self.down.clear()
        self.assertEqual(self.ticks(1), "RECOVERED")
        self.assertEqual(self.ticks(1), "OK")
        self.child.restart.assert_called_once()
        self.assertEqual([e["state"] for e in self.w.events], ["RECOVERED", "RESTARTING", "SUSPECT"])

    def test_cooldown_survives_process_restart(self):
        self.assertEqual(self.ticks(3), "FAILED")
        self.w = watch.Watch("stepnav", self.root)
        self.assertEqual(self.ticks(4), "COOLDOWN")
        self.child.restart.assert_called_once()
        with patch("probe_watch.time.time",return_value=watch.time.time()+3601):
            self.assertEqual(self.ticks(1), "FAILED")
        self.assertEqual(self.child.restart.call_count, 2)

    def test_common_fault_and_missing_permission(self):
        self.down.add(18711)
        self.assertEqual(self.ticks(3), "SHARED")
        self.down.remove(18711)
        self.data["paused"] = True
        self.assertEqual(self.ticks(1), "PAUSED")
        self.data["paused"] = False
        self.data["services"][0]["state"] = "PAUSED"
        self.assertEqual(self.ticks(1), "PAUSED")
        self.data["services"].pop()
        self.data["services"][0]["state"] = "ACTIVE"
        self.assertEqual(self.ticks(1), "BLOCKED")
        self.conn.request.side_effect = OSError()
        self.assertEqual(self.ticks(1), "BLOCKED")
        self.child.restart.assert_not_called()

    def test_invalid_stamp_or_write_failure_cannot_restart(self):
        (self.root / "restart.json").write_text("{}")
        self.assertEqual(self.ticks(3), "BLOCKED")
        (self.root / "restart.json").write_text("0")
        with patch("probe_watch.save", side_effect=OSError()), self.assertRaises(OSError):
            self.ticks(1)
        self.child.restart.assert_not_called()

    def test_dead_child_and_manual_companion(self):
        self.w = watch.Watch("eaai", self.root)
        self.down.clear()
        self.data["services"] = [
            {"state": "ACTIVE", "automatic": False, "project":
             {"origin": f"http://127.0.0.1:{port}", "environment": "Local"}}
            for port in watch.PORTS["eaai"]]
        self.child.poll.return_value = 1
        self.child.restart.side_effect = lambda *_: setattr(self.child.poll, "return_value", None)
        self.assertEqual(self.ticks(3), "RECOVERED")
        self.conn.request.assert_called_once_with("GET", "/api/monitor")


if __name__ == "__main__":
    unittest.main()
