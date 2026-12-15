"""Offline participant session contract. All homes, clocks and HTTPS replies are synthetic."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

helper = "session-1.2.7.py" if "--draft" in sys.argv else "session.py"
if "--draft" in sys.argv:
    sys.argv.remove("--draft")
source = Path(__file__).resolve().parents[1] / "participant" / helper
spec = importlib.util.spec_from_file_location("device", source)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

DIGEST = "a" * 64
LOGIN = ["login", DIGEST]
ME = {"id": 42, "login": "reader", "eligible": True, "tier": "T1"}
START = {"user_code": "ABCD-0123", "verification_uri": m.DEVICE, "interval": 5,
         "expires_in": 900, "poll_token": "synthetic-poll"}
TOKENS = {"access_token": "shr_at_example", "refresh_token": "shr_rt_example",
          "session_id": "ses_example", "access_expires_at": "2030-01-02T00:00:00.000Z",
          "refresh_expires_at": "2030-01-31T00:00:00.000Z"}
ISSUED = dict(TOKENS, status="ok", role="contributor", person={"id": 42, "login": "reader"})
NEW = dict(TOKENS, access_token="shr_at_changed", refresh_token="shr_rt_changed",
           access_expires_at="2030-01-03T00:00:00.000Z")
UNAUTH = (401, {"error": "unauthenticated"})
STATUS = {"mode": "normal", "protocol": {"version": m.VERSION, "sha256": DIGEST, "minisign_signed": True}}

if m.VERSION == "1.2.7":
    STATUS["protocol"].update(minisign_signed=False, github_release={
        "approver_id": 84518844, "pr": 42, "version": m.VERSION, "sha256": DIGEST,
    })


class Device(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.path = self.home / ".sphincs-review/device.json"
        self.now = m.expires("2030-01-01T00:00:00Z")
        self.network = patch.object(m.http.client, "HTTPSConnection", side_effect=AssertionError("real network"))
        self.network.start()
        self.addCleanup(self.network.stop)

    def cli(self, args, responses, fails=None, body=b"{}"):
        # Reload the helper on every call. No module-level state survives.
        spec.loader.exec_module(m)
        self.output = io.StringIO()
        self.stdin = io.TextIOWrapper(io.BytesIO(body))
        with patch.object(m.time, "time", return_value=self.now), patch.object(m.time, "sleep") as sleep, \
                patch.object(m, "request", side_effect=responses) as client, \
                patch.object(sys, "stdin", self.stdin), contextlib.redirect_stdout(self.output):
            if fails:
                with self.assertRaisesRegex(SystemExit, fails):
                    m.run(self.home, args)
            else:
                m.run(self.home, args)
        self.calls = client.call_args_list
        self.sleeps = [c.args[0] for c in sleep.call_args_list]
        self.assertEqual(len(self.calls), len(responses))
        for secret in ["shr_at_", "shr_rt_", "ses_example", START["poll_token"]]:
            self.assertNotIn(secret, self.output.getvalue())
        return self.output.getvalue()

    def sign_in(self, supervised=False):
        result = self.cli(LOGIN + (["supervised"] if supervised else []),
                          [(200, STATUS), (200, START), (200, {"status": "pending", "interval": 9}),
                           (200, ISSUED), (200, ME)])
        self.assertIn("ABCD-0123", result)
        self.assertIn('"resumed": false', result)
        self.assertEqual(self.sleeps, [5, 9])

    def test_device_then_restart_then_logout(self):
        self.sign_in(True)
        self.assertEqual(stat.S_IMODE(self.path.parent.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)
        result = self.cli(LOGIN, [(200, STATUS), (200, ME)])
        self.assertEqual(json.loads(result), {"resumed": True, "supervised": True, "me": ME})
        self.assertEqual(self.calls[1].args, ("GET", "/me"))
        self.cli(["mode", "42", "autopilot"], [])
        self.assertFalse(json.loads(self.cli(LOGIN, [(200, STATUS), (200, ME)]))["supervised"])
        self.cli(["logout", "42"], [(200, ME), (200, {"session_id": "ses_example"})])
        self.assertEqual(self.calls[1].args[:2], ("DELETE", "/auth/sessions/current"))
        self.assertFalse(self.path.exists())

    def test_refresh_after_restart_and_lock(self):
        self.sign_in()
        self.now += 86401
        with m.locked(self.home):
            self.cli(LOGIN, [], "Another session operation")
        self.cli(LOGIN, [(200, STATUS), (200, NEW), (200, ME)])
        self.assertEqual(self.calls[1].args[1], "/auth/refresh")
        self.assertEqual(self.calls[2].kwargs["token"], NEW["access_token"])
        saved = json.loads(self.path.read_text())
        self.assertEqual(saved["refresh_token"], NEW["refresh_token"])
        self.assertEqual(saved["refresh_expires_at"], TOKENS["refresh_expires_at"])
        self.cli(LOGIN, [(200, STATUS), (200, ME)])
        self.assertEqual(self.calls[1].kwargs["token"], NEW["access_token"])

    def test_unauthorized_access_then_rotated_credentials(self):
        self.sign_in()
        self.cli(LOGIN, [(200, STATUS), UNAUTH, (200, NEW), (200, ME)])
        self.assertEqual(self.calls[2].args[1], "/auth/refresh")
        self.assertEqual(self.calls[3].kwargs["token"], NEW["access_token"])

    def test_expiry_and_revocation_start_new_approval_only_on_login(self):
        self.sign_in(True)
        self.now += 31 * 86400
        self.cli(["call", "42", "GET", "/me"], [], "expired or revoked")
        self.now -= 31 * 86400
        self.cli(["call", "42", "GET", "/me"], [UNAUTH, (401, {"reason": "refresh-token-expired"})], "expired or revoked")
        self.assertNotIn("shr_rt_", self.path.read_text())
        self.sign_in()
        self.assertTrue(json.loads(self.path.read_text())["supervised"])
        self.now += 31 * 86400
        self.cli(LOGIN, [(200, STATUS), (200, START), (200, {"status": "denied"})], "expired")

    def test_failed_checks_never_reauthenticate(self):
        self.sign_in()
        old = self.path.read_bytes()
        for status in [dict(STATUS, mode="paused"), dict(STATUS, protocol=dict(STATUS["protocol"], sha256="wrong")),
                       dict(STATUS, protocol=dict(STATUS["protocol"], minisign_signed=False, github_release=None))]:
            self.cli(LOGIN, [(200, status)], "service status")
        self.cli(LOGIN, [(200, STATUS), (503, {})], "HTTP 503")
        self.cli(LOGIN, [(200, STATUS), (200, dict(ME, id=90))], "Account mismatch")
        self.cli(["call", "90", "GET", "/me"], [], "No matching")
        self.assertEqual(self.path.read_bytes(), old)
        self.now += 86401
        self.cli(LOGIN, [(200, STATUS), (429, {"retry_after": 15})], "Wait 15 seconds")
        self.assertFalse(json.loads(self.path.read_text()).get("rotating"))
        self.cli(LOGIN, [(200, STATUS), (401, {"reason": "account-suspended"})], "HTTP 401")
        self.cli(LOGIN, [(200, STATUS), (200, dict(NEW, session_id="ses_bad"))], "Unexpected")
        self.cli(LOGIN, [(200, STATUS)], "outcome unknown")

    def test_changed_account_cannot_replace_operator(self):
        self.sign_in()
        self.now += 31 * 86400
        other = dict(ISSUED, person=dict(ME, id=43))
        self.cli(LOGIN, [(200, STATUS), (200, START), (200, other), (200, {})], "Different GitHub")
        self.assertEqual(self.calls[-1].args[:2], ("DELETE", "/auth/sessions/current"))
        self.assertEqual(json.loads(self.path.read_text())["id"], 42)

    def test_refresh_retry_and_no_replay_of_writes(self):
        self.sign_in()
        self.now += 86401
        key = str(uuid.uuid4())
        args = ["call", "42", "POST", "/leases/next", key]
        self.cli(args, [TimeoutError(), (200, NEW), (200, ME), UNAUTH], "1")
        self.assertEqual(self.calls[0], self.calls[1])
        self.assertEqual(self.calls[-1].args, ("POST", "/leases/next", b"{}", NEW["access_token"], key))
        self.assertEqual(json.loads(self.output.getvalue())["http"], 401)
        self.cli(["call", "42", "GET", "/me/attention"], [(200, ME), (200, {"items": []})])
        self.assertEqual(self.calls[-1].args[1], "/me/attention")

    def test_stale_or_invalid_approval_stops_before_login(self):
        if m.VERSION != "1.2.7":
            status = dict(STATUS, protocol=dict(STATUS["protocol"], minisign_signed=False, github_release={"pr": 42}))
            self.cli(LOGIN, [(200, status)], "service status")
            return
        for change in [dict(approver_id=1), dict(pr=0), dict(pr=True), dict(version="1.2.6"), dict(sha256="wrong")]:
            release = dict(STATUS["protocol"]["github_release"], **change)
            status = dict(STATUS, protocol=dict(STATUS["protocol"], github_release=release, minisign_signed=True))
            self.cli(LOGIN, [(200, status)], "service status")

    def test_bad_json_never_sent_and_corrected_bytes_preserved(self):
        self.sign_in()
        key = str(uuid.uuid4())
        args = ["call", "42", "POST", "/reports/bug", key]
        if m.VERSION == "1.2.7":
            for body in [b'{"steps":"one\ntwo"}', b'[]', b'\xff', b' ' * 65536]:
                with self.subTest(size=len(body)):
                    self.cli(args, [], "Request not sent", body)
        body = json.dumps({"steps": "one\ntwo"}).encode()
        self.cli(args, [(200, ME), (200, {})], body=body)
        self.assertEqual(self.calls[-1].args, ("POST", "/reports/bug", body, TOKENS["access_token"], key))

    def test_no_downgrade_and_no_ineligible_claim(self):
        self.sign_in()
        self.cli(LOGIN + ["supervised"], [(200, STATUS), (503, {})], "HTTP 503")
        args = ["call", "42", "POST", "/leases/next", str(uuid.uuid4())]
        self.cli(args, [(200, ME)], "Review results", b'{"agent":{"autonomy":"autopilot"}}')
        self.cli(args, [(200, dict(ME, eligible=False))], "not eligible")
        self.cli(args, [(200, ME), (200, {})], body=b'{"agent":{"autonomy":"supervised"}}')

    def test_interrupted_rotation_keeps_guard_on_rate_limited_retry(self):
        self.sign_in()
        self.now += 86401
        self.cli(LOGIN, [(200, STATUS), TimeoutError(), (429, {})], "HTTP 429")
        self.cli(LOGIN, [(200, STATUS)], "outcome unknown")

    def test_late_access_only_usable_for_revocation_after_deadline(self):
        self.sign_in()
        self.now += 29 * 86400 + 100
        late = dict(NEW, access_expires_at="2030-01-31T00:01:40.000Z")
        self.cli(LOGIN, [(200, STATUS), (200, late), (200, ME)])
        self.now += 86400 - 90
        self.cli(["call", "42", "GET", "/me"], [], "expired or revoked")
        self.cli(["logout", "42"], [(200, ME), (200, {})])
        self.assertEqual(self.calls[-1].args[1], "/auth/sessions/current")

    def test_private_storage_and_explicit_forget(self):
        self.sign_in()
        self.path.chmod(0o644)
        with self.assertRaisesRegex(SystemExit, "Unsafe session file"):
            m.run(self.home, LOGIN)
        self.path.unlink()
        self.path.symlink_to(self.home / "other")
        with self.assertRaises(OSError):
            m.run(self.home, LOGIN)
        self.cli(["forget"], [])
        self.path.parent.chmod(0o755)
        self.cli(LOGIN, [], "Unsafe session directory")
        self.path.parent.rename(self.home / "elsewhere")
        self.path.parent.symlink_to(self.home / "elsewhere")
        self.cli(LOGIN, [], "Unsafe session directory")

    def test_rejects_nonparticipant_routes_and_redirects(self):
        self.sign_in()
        for path in ["https://example.invalid", "//example.invalid", "/auth/device/poll", "/admin",
                     "/me/../../admin", "/questions/1/accept-answer", "/reviews/1/confirm-human"]:
            self.cli(["call", "42", "POST", path, str(uuid.uuid4())], [], "Unsupported")
        self.network.stop()
        with patch.object(m.http.client, "HTTPSConnection") as https:
            conn = https.return_value
            conn.getresponse.return_value.status = 302
            with self.assertRaisesRegex(SystemExit, "Redirect refused"):
                m.request("GET", "/me")
            https.assert_called_once_with("sphincs.review", timeout=30)
            self.assertEqual(conn.request.call_count, 1)


if __name__ == "__main__":
    unittest.main()
