"""SPHINCS device sessions. Run only the copy pinned in the verified protocol."""
import datetime
import fcntl
import http.client
import json
import os
import re
import stat
import sys
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

VERSION = "1.2.7"
CACHE = "device.json"
DEVICE = "https://github.com/login/device"
ROUTES = {
    "GET": r"/me(?:/attention|/ledger)?",
    "PUT": r"/me/profile",
    "POST": (r"/(?:auth/recheck-tier|leases/(?:next|claim)|ids/reserve|questions|"
             r"reports/(?:prior-work|content-concern|bug)|"
             r"leases/LSE-[0-9]+/(?:heartbeat|extend|notes|release|submissions))"),
}


def require(ok, message="Unexpected session data. Stop and check the account."):
    if not ok:
        raise SystemExit(message)


@contextmanager
def private_file(path, create=False):
    flags = os.O_NOFOLLOW | os.O_NONBLOCK
    flags |= os.O_WRONLY | os.O_CREAT | os.O_EXCL if create else os.O_RDONLY
    with os.fdopen(os.open(path, flags, 0o600), "w" if create else "r", encoding="utf-8") as file:
        info = os.fstat(file.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600,
                "Unsafe session file. Stop and check ownership and permissions.")
        yield file


@contextmanager
def locked(home):
    # A stable lock, separate from the atomically replaced session file.
    require(home.is_absolute() and home.stat().st_uid == os.geteuid()
            and not home.stat().st_mode & 0o022, "A private, user-owned home directory is required.")
    folder = home / ".sphincs-review"
    folder.mkdir(mode=0o700, exist_ok=True)
    info = folder.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o700, "Unsafe session directory. Stop.")
    lock = folder / "device.lock"
    try:
        with private_file(lock, create=True):
            pass
    except FileExistsError:
        pass
    with private_file(lock) as file:
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another session operation is running. Wait and retry.")
        yield folder / CACHE


def save(path, data):
    tmp = path.with_name(uuid.uuid4().hex)
    try:
        with private_file(tmp, create=True) as file:
            json.dump(data, file)
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def request(method, route, body=None, token=None, key=None):
    # Never accept a caller-selected origin, proxy, redirect or Authorization header.
    conn = http.client.HTTPSConnection("sphincs.review", timeout=30)
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if method != "GET":
        headers["Idempotency-Key"] = key or str(uuid.uuid4())
    try:
        conn.request(method, "/api/v1" + route, body, headers)
        res = conn.getresponse()
        require(not 300 <= res.status < 400, "Redirect refused.")
        data = json.loads(res.read(4 * 1024 * 1024))
        require(isinstance(data, dict))
        return res.status, data
    finally:
        conn.close()


def checked(result):
    code, data = result
    if not 200 <= code < 300:
        delay = data.get("retry_after")
        wait = f" Wait {delay} seconds." if type(delay) is int else ""
        raise SystemExit(f"Session request failed (HTTP {code}).{wait} No new sign-in started.")
    return data


def expires(iso):
    stamp = datetime.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    require(stamp.tzinfo is not None)
    return stamp.timestamp()


def credentials(data):
    result = {}
    for name, prefix in [("access_token", "shr_at_"), ("refresh_token", "shr_rt_"), ("session_id", "ses_")]:
        require(re.fullmatch(prefix + r"[A-Za-z0-9_-]+", data[name]))
        result[name] = data[name]
    for name in ("access_expires_at", "refresh_expires_at"):
        expires(data[name])
        result[name] = data[name]
    return result


def device_login():
    start = checked(request("POST", "/auth/device/start", b"{}"))
    code = start["user_code"]
    require(start["verification_uri"] == DEVICE and re.fullmatch(r"[A-Z0-9]{4}-[A-Z0-9]{4}", code))
    print(f"Waiting for GitHub approval. Open {DEVICE} and enter the code {code}.", flush=True)
    poll = json.dumps({"poll_token": start["poll_token"]}).encode()
    deadline = time.monotonic() + start["expires_in"]
    interval = start["interval"]
    while time.monotonic() + interval < deadline:
        require(type(interval) is int and interval > 0)
        time.sleep(interval)
        data = checked(request("POST", "/auth/device/poll", poll))
        if data["status"] in ("expired", "denied"):
            break
        if data["status"] == "ok":
            require(data["role"] == "contributor")
            print("GitHub approved. Checking your SPHINCS account.", flush=True)
            return dict(credentials(data), id=data["person"]["id"], login=data["person"]["login"])
        require(data["status"] == "pending")
        interval = data.get("interval", interval)
    raise SystemExit("Code expired. Start a new sign-in.")


def refresh(path, session):
    if expires(session["refresh_expires_at"]) <= time.time():
        return False
    # An interrupted exchange might have rotated the credential. Replaying a
    # retired token outside the server's short retry window revokes the family.
    require(not session.get("rotating"), "Refresh outcome unknown. Revoke this session, then forget it.")
    session["rotating"] = True
    save(path, session)
    body = json.dumps({"refresh_token": session["refresh_token"]}).encode()
    key = str(uuid.uuid4())
    retried = False
    started = time.monotonic()
    try:
        result = request("POST", "/auth/refresh", body, key=key)
    except (OSError, http.client.HTTPException):
        retried = True
        # The API permits exactly one quick replay of the same exchange.
        require(time.monotonic() - started < 45, "Refresh outcome unknown. Stop.")
        result = request("POST", "/auth/refresh", body, key=key)
    code, data = result
    if code == 401 and data.get("reason") in ("refresh-token-invalid", "refresh-token-expired"):
        # Keep the identity and review preference through a reauthorization.
        save(path, {"id": session["id"], "supervised": session["supervised"], "revoked": True})
        return False
    if code in (401, 429) and not retried:
        session.pop("rotating")
        save(path, session)
    replacement = credentials(checked(result))
    require(replacement["session_id"] == session["session_id"])
    session.update(replacement)
    session.pop("rotating")
    save(path, session)
    return True


def identify(path, session, *, logout=False):
    if not session or session.get("revoked"):
        return None
    require(not session.get("rotating"), "Refresh outcome unknown. Revoke this session, then forget it.")
    # A late refresh can leave valid access beyond the original deadline.
    # After that point permit only explicit revocation.
    if not logout and expires(session["refresh_expires_at"]) <= time.time():
        return None
    renewed = False
    if expires(session["access_expires_at"]) <= time.time() + (0 if logout else 120):
        if not refresh(path, session):
            return None
        renewed = True
    result = request("GET", "/me", token=session["access_token"])
    if result[0] == 401 and not renewed:
        if not refresh(path, session):
            return None
        result = request("GET", "/me", token=session["access_token"])
    me = checked(result)
    require(type(me["id"]) is int and me["id"] == session["id"] and me["login"] == session["login"]
            and type(me["eligible"]) is bool,
            "Account mismatch. Stop before taking any action.")
    return me


def login(path, session, digest, supervised):
    status = checked(request("GET", "/status"))
    protocol = status["protocol"]
    release = protocol.get("github_release")
    require(status["mode"] == "normal" and isinstance(release, dict)
            and release.get("approver_id") == 84518844
            and release.get("sha256") == digest and release.get("version") == VERSION
            and type(release.get("pr")) is int and release["pr"] > 0
            and protocol["version"] == VERSION and protocol["sha256"] == digest,
            "Check service status and the GitHub-approved protocol before device sign-in.")
    if session and supervised and not session["supervised"]:
        # Do not silently downgrade a requested review mode if the network fails.
        session["supervised"] = True
        save(path, session)
    me = identify(path, session)
    resumed = me is not None
    if not resumed:
        previous = session
        session = device_login()
        session["supervised"] = supervised or bool(previous and previous["supervised"])
        if previous and previous["id"] != session["id"]:
            checked(request("DELETE", "/auth/sessions/current", b"{}", session["access_token"]))
            raise SystemExit("Different GitHub account. New session revoked. Stop.")
        save(path, session)
        me = identify(path, session)
        require(me is not None)
    return {"resumed": resumed, "supervised": session["supervised"], "me": me}


def call(path, session, args):
    method, route = args[:2]
    require(re.fullmatch(ROUTES.get(method, r"(?!)"), route), "Unsupported participant route.")
    body = key = None
    if method == "GET":
        require(len(args) == 2)
    else:
        require(len(args) == 3 and str(uuid.UUID(args[2])) == args[2], "Supply an idempotency UUID.")
        key = args[2]
        body = sys.stdin.buffer.read(65536)
        invalid = "Request not sent. Supply one JSON object under 64 KiB on stdin."
        require(len(body) < 65536, invalid)
        try:
            payload = json.loads(body)
        except (ValueError, RecursionError):
            raise SystemExit(invalid) from None
        require(isinstance(payload, dict), invalid)
    # Never automatically replay a participant operation, even on a 401.
    me = identify(path, session)
    require(me, "Session expired or revoked. Run login again.")
    if method == "GET" and route == "/me":
        print(json.dumps({"http": 200, "body": me}))
        return
    if route in ("/leases/next", "/leases/claim", "/questions"):
        require(me["eligible"], "This account is not eligible. Check /me.")
    if route in ("/leases/next", "/leases/claim") and session["supervised"]:
        require(payload.get("agent", {}).get("autonomy") == "supervised",
                "Review results mode is active. Stop and check the declaration.")
    code, data = request(method, route, body, session["access_token"], key)
    print(json.dumps({"http": code, "body": data}))
    if not 200 <= code < 300:
        raise SystemExit(1)


def run(home, args):
    with locked(home) as path:
        if args == ["forget"]:
            path.unlink(missing_ok=True)
            return
        try:
            with private_file(path) as file:
                session = json.loads(file.read(8192))
            if not session.get("revoked"):
                credentials(session)
            require(type(session["id"]) is int and type(session["supervised"]) is bool)
        except FileNotFoundError:
            session = None
        if args[0] == "login":
            require(len(args) in (2, 3) and re.fullmatch("[0-9a-f]{64}", args[1])
                    and args[2:] in ([], ["supervised"]), "Expected login DIGEST [supervised].")
            print(json.dumps(login(path, session, args[1], len(args) == 3)))
            return
        require(session and str(session["id"]) == args[1], "No matching saved session. Stop.")
        if args[0] == "call":
            call(path, session, args[2:])
        elif args[0] == "mode" and len(args) == 3 and args[2] in ("supervised", "autopilot"):
            session["supervised"] = args[2] == "supervised"
            save(path, session)
        elif args[0] == "logout" and len(args) == 2:
            if identify(path, session, logout=True):
                checked(request("DELETE", "/auth/sessions/current", b"{}", session["access_token"]))
            path.unlink(missing_ok=True)
        else:
            raise SystemExit("Expected login, call, mode, logout or forget.")


if __name__ == "__main__":
    os.umask(0o077)
    os.environ.pop("SSLKEYLOGFILE", None)
    try:
        run(Path.home(), sys.argv[1:])
    except (Exception, KeyboardInterrupt):
        sys.exit("Session operation interrupted or failed. Check state before retrying. Never share credentials.")
