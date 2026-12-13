"""Exercise the pinned helper offline, including real Git object transfer to a temporary bare repository."""
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / "participant/maintainer.py"
spec = importlib.util.spec_from_file_location("participant", source)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

BASE = {"id": m.BASE_ID, "full_name": m.BASE, "fork": False, "permissions": {"admin": True}}
USER = {"id": 42, "login": "reader", "type": "User"}
FORK = {"id": 123, "owner": USER, "fork": True, "full_name": "reader/contributions",
        "parent": BASE, "permissions": {"push": True}}
BRANCH = "t/TASK-000017/000003"
URL = "https://github.com/reader/contributions.git"
TOKENS = ["github_pat_" + role for role in ("syntheticFork", "syntheticPR")]


class Participant(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        env = patch.dict(os.environ, {"HOME": str(home), "PATH": os.environ["PATH"]}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.addCleanup(os.chdir, Path.cwd())
        clone = home / "working"
        clone.mkdir()
        os.chdir(clone)
        m.git("init", "-q", "--template=", "-b", BRANCH)
        m.git("remote", "add", "origin", URL)
        self.repo = home / "remote.git"
        m.git("init", "--bare", "--template=", str(self.repo))
        self.commit()
        self.writes = []
        self.profile = [42, 123, *TOKENS]
        self.base, self.fork, self.pr_user = BASE, FORK, USER
        self.pr = {"user": USER, "number": 17, "state": "open", "base": {"repo": BASE, "ref": "main"},
                   "head": {"repo": FORK, "ref": BRANCH, "sha": self.sha}}
        self.runner = m.run
        for p in (patch.object(m, "keychain", return_value=self.profile), patch.object(m, "run", self.run_command),
                  patch.object(sys, "stdout", io.StringIO()), patch.object(sys, "stdin", io.StringIO("form\n"))):
            p.start()
            self.addCleanup(p.stop)

    def commit(self):
        m.git("-c", "user.name=Test", "-c", "user.email=t@example.invalid",
              "commit", "--allow-empty", "-q", "-m", "synthetic")
        self.sha = m.git("rev-parse", "HEAD")

    def run_command(self, cmd, *, token=None, data="", **kwargs):
        if cmd[0] == "git":
            if "push" in cmd:
                self.assertEqual(token, TOKENS[0])
                self.assertIn("http.followRedirects=false", cmd)
                self.assertIn("core.hooksPath=/dev/null", cmd)
                self.assertEqual(cmd[-2], URL)
                self.assertIn("--force-with-lease=refs/heads/" + BRANCH + ":", " ".join(cmd))
                self.writes.append("push")
                cmd = [*cmd[:-2], str(self.repo), cmd[-1]]
            else:
                self.assertIsNone(token)
            return self.runner(cmd, **kwargs)
        self.assertEqual(cmd[0], "gh")
        self.assertIn(token, TOKENS)
        if cmd[1] == "auth":
            return ""
        path = cmd[4]
        if path == "user":
            return json.dumps(USER if token == TOKENS[0] else self.pr_user)
        if path.startswith("repos/reader/contributions"):
            self.assertEqual(token, TOKENS[0])
            if "/git/ref/" in path:
                sha = self.runner(["git", "rev-parse", "refs/heads/" + BRANCH], cwd=self.repo)
                return json.dumps({"ref": "refs/heads/" + BRANCH, "object": {"sha": sha}})
            return json.dumps(self.fork)
        self.assertEqual(token, TOKENS[1])
        if path == "repos/" + m.BASE:
            return json.dumps(self.base)
        self.assertIn(path, ("repos/" + m.BASE + "/pulls", "repos/" + m.BASE + "/pulls/17"))
        if data:
            self.writes.append((cmd[6], json.loads(data)))
        return json.dumps(self.pr)

    def call(self, *args):
        m.main("reader", "contributions", *args)

    def test_no_inherited_cli_config_or_credentials(self):
        with patch.dict(os.environ, {"GH_CONFIG_DIR": "/old", "GITHUB_TOKEN": "ambient", "GIT_TRACE": "1"}), \
                patch.object(m.subprocess, "run") as child:
            child.return_value.returncode = 0
            child.return_value.stdout = ""
            self.runner(["gh", "auth", "status"], token=TOKENS[0])
            env = child.call_args.kwargs["env"]
            self.assertEqual(env["GH_TOKEN"], TOKENS[0])
            self.assertNotEqual(env["GH_CONFIG_DIR"], "/old")
            self.assertNotIn("GITHUB_TOKEN", env)
            self.assertNotIn("GIT_TRACE", env)
            self.assertNotIn(TOKENS[0], str(child.call_args.args))

    def test_operator_setup_requires_explicit_confirmation(self):
        with patch.object(sys.stdin, "isatty", return_value=True), patch.object(sys.stdout, "isatty", return_value=True), \
                patch.object(m.getpass, "getpass", side_effect=TOKENS) as prompt:
            with patch("builtins.input", return_value="no"), self.assertRaises(SystemExit):
                self.call("setup")
            prompt.assert_not_called()
            with patch("builtins.input", return_value="reader/contributions"):
                self.call("setup")
            m.keychain.assert_called_once_with("reader", "contributions", self.profile)
            self.assertNotIn("github_pat_", sys.stdout.getvalue())

    def test_owner_can_check_push_and_submit(self):
        self.call("check")
        self.assertFalse(self.writes)
        self.call("push", BRANCH)
        self.call("create", BRANCH, "title")
        self.assertEqual(self.writes, ["push", ("POST", {"title": "title", "body": "form\n",
                         "head": "reader:" + BRANCH, "base": "main", "maintainer_can_modify": False})])
        self.assertNotIn("github_pat_", sys.stdout.getvalue())
        old = self.sha
        self.commit()
        with self.assertRaises(SystemExit):
            self.call("push", BRANCH, "a" * 40)
        self.call("push", BRANCH, old)
        self.pr["head"]["sha"] = self.sha
        with patch.object(sys, "stdin", io.StringIO("revision")):
            self.call("edit", BRANCH, "17", "updated")
        self.call("close", BRANCH, "17")
        self.assertEqual(self.writes[-2:], [("PATCH", {"title": "updated", "body": "revision"}),
                                           ("PATCH", {"state": "closed"})])

    def test_no_fallback(self):
        for profile in ([42, 123, *TOKENS[:1], TOKENS[0]], [42, 123, "classic", TOKENS[1]],
                        [21, 123, *TOKENS], [42, 789, *TOKENS]):
            with self.subTest(profile=profile), patch.object(m, "keychain", return_value=profile), self.assertRaises(SystemExit):
                self.call("push", BRANCH)
        with patch.dict(os.environ, GH_TOKEN="ambient"), self.assertRaises(SystemExit):
            self.call("check")
        self.pr_user = dict(USER, login="other")
        with self.assertRaises(SystemExit):
            self.call("check")
        self.assertFalse(self.writes)

    def test_rejects_redirects_and_unknown_access(self):
        for self.fork in (BASE, dict(FORK, id=m.BASE_ID), dict(FORK, owner=dict(USER, id=43)),
                          dict(FORK, parent=dict(BASE, id=8)), dict(FORK, permissions={"push": False})):
            with self.assertRaises(SystemExit):
                self.call("push", BRANCH)
        self.fork = FORK
        for self.base in (dict(BASE, id=42), dict(BASE, permissions={"admin": None})):
            with self.assertRaises(SystemExit):
                self.call("check")
        self.base = BASE
        m.git("config", "--add", "remote.origin.pushurl", URL)
        m.git("config", "--add", "remote.origin.pushurl", "https://github.com/" + m.BASE + ".git")
        with self.assertRaises(SystemExit):
            self.call("push", BRANCH)
        self.assertFalse(self.writes)

    def test_refuses_unrelated_or_changed_pr(self):
        for args in (("push", "main"), ("push", "m/fix"), ("push", BRANCH, ""), ("push", BRANCH, "abc"),
                     ("push", "p/other"), ("approve", BRANCH, "17")):
            with self.assertRaises(SystemExit):
                self.call(*args)
        self.assertFalse(self.writes)
        self.call("push", BRANCH)
        original = self.pr
        for self.pr in (dict(original, user={"id": 12}), dict(original, state="closed"),
                        dict(original, head=dict(original["head"], sha="b"*40)),
                        dict(original, base=dict(original["base"], ref="other"))):
            with self.assertRaises(SystemExit):
                self.call("close", BRANCH, "17")
        self.commit()
        with self.assertRaises(SystemExit):
            self.call("create", BRANCH, "stale")
        self.assertEqual(self.writes, ["push"])


if __name__ == "__main__":
    unittest.main()
