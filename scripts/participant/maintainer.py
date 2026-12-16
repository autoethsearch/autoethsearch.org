"""Operator-installed, protocol-pinned participant helper. Run with python3 -I."""
import getpass
import json
import os
import re
import subprocess
import sys
import tempfile
import warnings
from pathlib import Path

BASE = "autoethsearch/autoethsearch.org"
BASE_ID = 1494257570
BRANCH = re.compile(r"t/(?:TASK-[0-9]+|unsolicited-finding)/[0-9]+(?:/FND-[0-9]+)?"
                    r"|r/REV-[0-9]+|[wa]/FND-[0-9]+|p/[a-z0-9]+(?:-[a-z0-9]+)*")


def require(ok, message):
    if not ok:
        raise SystemExit("SPHINCS stopped: " + message)


def run(args, *, token=None, data="", cwd=None, timeout=60):
    # No inherited tokens, credential overrides, trace settings or interactive fallback.
    env = dict(PATH=os.environ["PATH"], HOME=str(Path.home()), GH_HOST="github.com",
               GH_PROMPT_DISABLED="1", GIT_TERMINAL_PROMPT="0", GH_NO_UPDATE_NOTIFIER="1",
               GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    for name in ("DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "LANG"):
        if name in os.environ:
            env[name] = os.environ[name]
    if args[0] == "git" and args[1] == "remote":
        # Inspect the operator's *effective* URL including global insteadOf rules.
        del env["GIT_CONFIG_GLOBAL"], env["GIT_CONFIG_NOSYSTEM"]
    with tempfile.TemporaryDirectory() as isolated:
        if token:
            env["GH_CONFIG_DIR"] = isolated
            env["GH_TOKEN"] = token
        result = subprocess.run(args, env=env, input=data, capture_output=True, text=True,
                                timeout=timeout, cwd=cwd)
    require(result.returncode == 0, args[0] + " " + args[1] + " failed. Check setup and remote state before retrying.")
    return result.stdout.rstrip("\n")


def keychain(login, name, pair=None):
    helper = {"darwin": "credential-osxkeychain", "linux": "credential-libsecret"}.get(sys.platform)
    require(helper, "use macOS Keychain or Linux Git libsecret")
    entry = f"protocol=https\nhost=participant.sphincs.invalid\nusername={login}.{name}\n"
    if pair:
        entry += "password=" + json.dumps(pair, separators=(",", ":")) + "\n"
    reply = run(["git", helper, "store" if pair else "get"], data=entry + "\n", cwd=Path.home())
    if not pair:
        fields = dict(line.split("=", 1) for line in reply.splitlines() if "=" in line)
        require("password" in fields, "operator setup required")
        return json.loads(fields["password"])


def api(token, endpoint, payload=None, method="POST"):
    args = ["gh", "api", "--hostname", "github.com", endpoint]
    if payload is not None:
        args += ["--method", method, "--input", "-"]
    return json.loads(run(args, token=token, cwd=Path.home(),
                          data="" if payload is None else json.dumps(payload)))


def verify(login, name, pair):
    fork_token, pr_token = pair
    require(fork_token != pr_token and all(re.fullmatch(r"github_pat_[A-Za-z0-9_]+", t) for t in pair),
            "two distinct fine-grained tokens required")
    identities = []
    for token in pair:
        run(["gh", "auth", "status", "--active", "--hostname", "github.com"], token=token, cwd=Path.home())
        user = api(token, "user")
        require(user["login"] == login and user["id"] > 0, "different GitHub login")
        identities.append(user["id"])
    require(identities[0] == identities[1], "different GitHub identities")
    base = api(pr_token, "repos/" + BASE)
    require(base["id"] == BASE_ID and base["full_name"] == BASE and base["fork"] is False
            and type(base["permissions"]["admin"]) is bool, "unexpected upstream or unknown permissions")
    fork = api(fork_token, f"repos/{login}/{name}")
    require(fork["full_name"] == f"{login}/{name}" and fork["fork"] is True
            and fork["owner"]["type"] == "User" and fork["owner"]["login"] == login
            and fork["owner"]["id"] == identities[0] and fork["permissions"]["push"] is True
            and fork["id"] > 0 and fork["id"] != BASE_ID and fork["parent"]["id"] == BASE_ID
            and fork["parent"]["full_name"] == BASE, "expected your writable personal fork")
    return identities[0], fork["id"]


def setup(login, name):
    require(sys.stdin.isatty() and sys.stdout.isatty(), "interactive operator setup only")
    warnings.simplefilter("error", getpass.GetPassWarning)
    print(f"Verify both grants on GitHub. Only {login}/{name} Contents write and only {BASE} Pull requests write.")
    print("Allow required metadata only. No other grants. GitHub account flags cannot verify token scope.")
    require(input("Type the exact fork name (owner/repo) to confirm both grants: ") == f"{login}/{name}", "cancelled")
    pair = [getpass.getpass(label + " fine-grained token: ") for label in ("Fork", "PR")]
    user_id, fork_id = verify(login, name, pair)
    keychain(login, name, [user_id, fork_id, *pair])
    print("Keychain setup complete. Run check inside the fork before leasing.")


def git(*args):
    return run(["git", *args])


def push(url, token, branch, sha, old):
    require(not old or re.fullmatch("[0-9a-f]{40}", old), "invalid previous head")
    ref = "refs/heads/" + branch
    # Keep participant clone configuration and hooks out of the credential-bearing process.
    objects = Path(git("rev-parse", "--git-path", "objects")).resolve(strict=True)
    require("\n" not in str(objects), "invalid objects path")
    with tempfile.TemporaryDirectory() as tmp:
        run(["git", "init", "--bare", "--quiet", "--template=", tmp], cwd=Path.home())
        Path(tmp, "objects/info/alternates").write_text(str(objects) + "\n")
        run(["git", "-c", "http.followRedirects=false", "-c", "credential.helper=",
             "-c", "credential.helper=!gh auth git-credential", "-c", "core.hooksPath=/dev/null",
             "push", "--no-follow-tags", f"--force-with-lease={ref}:{old}", url, f"{sha}:{ref}"],
            token=token, cwd=tmp, timeout=180)


def main(login, name, action, *args):
    require(re.fullmatch("[A-Za-z0-9][A-Za-z0-9-]*", login) and
            re.fullmatch("[A-Za-z0-9_.][A-Za-z0-9_.-]*", name) and name not in (".", ".."), "invalid identity")
    require(not any(os.environ.get(k) for k in ("GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN",
                                                 "GITHUB_ENTERPRISE_TOKEN")), "remove ambient GitHub credentials")
    if action == "setup" and not args:
        return setup(login, name)
    require(len(args) in {"check": (0,), "push": (1, 2), "create": (2,), "edit": (3,), "close": (2,)}.get(action, ()),
            "invalid operation")
    fork = f"{login}/{name}"
    url = f"https://github.com/{fork}.git"
    require(git("remote", "get-url", "--all", "origin") == url and
            git("remote", "get-url", "--push", "--all", "origin") == url, "unexpected or multiple origins")
    require(git("rev-parse", "--is-shallow-repository") == "false", "use a full clone of the verified fork")
    user_id, fork_id, fork_token, pr_token = keychain(login, name)
    require(verify(login, name, (fork_token, pr_token)) == (user_id, fork_id), "identity or fork changed")
    if action == "check":
        print(f"Verified {fork}. No GitHub writes.")
        return
    branch = args[0]
    require(BRANCH.fullmatch(branch) and git("branch", "--show-current") == branch, "wrong task branch")
    sha = git("rev-parse", "--verify", "HEAD^{commit}")
    require(re.fullmatch("[0-9a-f]{40}", sha), "invalid local commit")
    if action == "push":
        if len(args) == 2:
            require(args[1], "empty previous head")
        push(url, fork_token, branch, sha, args[1] if len(args) == 2 else "")
    remote = api(fork_token, f"repos/{fork}/git/ref/heads/{branch}")
    require(remote["ref"] == "refs/heads/" + branch and remote["object"]["sha"] == sha, "fork head mismatch")
    if action == "push":
        print("Verified fork push", sha)
        return
    path = f"repos/{BASE}/pulls"

    def own(pr):
        require(pr["user"]["id"] == user_id and pr["base"]["repo"]["id"] == BASE_ID
                and pr["base"]["ref"] == "main" and pr["head"]["repo"]["id"] == fork_id
                and pr["head"]["ref"] == branch and pr["head"]["sha"] == sha, "unexpected PR or head")

    payload = {}
    if action != "create":
        number = args[1]
        require(re.fullmatch("[1-9][0-9]*", number), "invalid PR number")
        path += "/" + number
        existing = api(pr_token, path)
        own(existing)
        require(existing["state"] == "open" and existing["number"] == int(number), "expected open PR")
    else:
        payload.update(head=f"{login}:{branch}", base="main", maintainer_can_modify=False)
    if action == "close":
        payload.update(state="closed")
    else:
        body = sys.stdin.read(65537)
        require(body.strip() and len(body) <= 65536 and args[-1].strip(), "expected title and PR form on stdin")
        payload.update(title=args[-1], body=body)
    pr = api(pr_token, path, payload, "POST" if action == "create" else "PATCH")
    own(pr)
    if action != "create":
        require(pr["number"] == int(number), "different PR returned")
    print(f"https://github.com/{BASE}/pull/{int(pr['number'])}")


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except (OSError, ValueError, TypeError, KeyError, EOFError, subprocess.SubprocessError,
            getpass.GetPassWarning, KeyboardInterrupt):
        sys.exit("SPHINCS stopped. Verify setup and remote state before retrying.")
