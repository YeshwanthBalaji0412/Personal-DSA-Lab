"""
Python step-tracer + syntax checker for DSA Lab.

Mirrors the Java JDI tracer: runs the user's program and records the value of
every local variable at every executed source line, emitting JSON identical in
shape to the Java tracer so the front-end treats both languages the same.

Usage:
  python3 pytracer.py check <userFile>
      -> prints {"ok": true} or {"ok": false, "error": {line, column, message}}

  python3 pytracer.py trace <userFile> <stdinFile> <progOutFile>
      -> runs the program (stdin from stdinFile, stdout to progOutFile) and
         prints {"steps": [...], "truncated": bool, "stepCount": n, "error": str|null}
"""
import sys
import json
import types

MAX_STEPS = 25000
MAX_ELEMS = 100
MAX_STR = 200
MAX_DEPTH = 3

SKIP_TYPES = (
    types.ModuleType,
    types.FunctionType,
    types.BuiltinFunctionType,
    types.MethodType,
    type,
)


def fmt(v, depth=MAX_DEPTH):
    """Render a value into a short string. Lists -> [a, b, c] so the front-end
    visualizer can draw them as cells (same format as the Java tracer)."""
    try:
        if v is None:
            return "None"
        if isinstance(v, bool):
            return "True" if v else "False"
        if isinstance(v, (int, float)):
            return repr(v)
        if isinstance(v, str):
            s = v if len(v) <= MAX_STR else v[:MAX_STR] + "…"
            return repr(s)
        if isinstance(v, (list, tuple)):
            opn, cls = ("[", "]") if isinstance(v, list) else ("(", ")")
            if depth <= 0:
                return opn + "…" + cls
            n = len(v)
            show = min(n, MAX_ELEMS)
            parts = [fmt(v[i], depth - 1) for i in range(show)]
            if n > show:
                parts.append("…+%d" % (n - show))
            return opn + ", ".join(parts) + cls
        if isinstance(v, dict):
            if depth <= 0:
                return "{…}"
            items = list(v.items())[:MAX_ELEMS]
            parts = ["%s: %s" % (fmt(k, depth - 1), fmt(val, depth - 1)) for k, val in items]
            if len(v) > MAX_ELEMS:
                parts.append("…")
            return "{" + ", ".join(parts) + "}"
        if isinstance(v, (set, frozenset)):
            if depth <= 0:
                return "{…}"
            items = list(v)[:MAX_ELEMS]
            parts = [fmt(x, depth - 1) for x in items]
            return "{" + ", ".join(parts) + "}"
        r = repr(v)
        return r if len(r) <= MAX_STR else r[:MAX_STR] + "…"
    except Exception:
        return "<unrepr>"


def collect_vars(frame):
    out = {}
    for k, v in list(frame.f_locals.items()):
        if k.startswith("__"):
            continue
        if isinstance(v, SKIP_TYPES):
            continue
        out[k] = fmt(v)
    return out


def do_check(source, user_file):
    try:
        compile(source, user_file, "exec")
        print(json.dumps({"ok": True}))
    except SyntaxError as e:
        print(json.dumps({
            "ok": False,
            "error": {"line": e.lineno or 1, "column": e.offset or 1, "message": e.msg},
        }))


def do_trace(source, user_file, stdin_file, progout_file):
    steps = []
    state = {"n": 0, "truncated": False}
    code_obj = compile(source, user_file, "exec")

    def depth_of(frame):
        d = 0
        f = frame
        while f is not None:
            if f.f_code.co_filename == user_file:
                d += 1
            f = f.f_back
        return d

    def tracer(frame, event, arg):
        # Only trace the user's own file; returning None skips library frames.
        if frame.f_code.co_filename != user_file:
            return None
        if event == "line":
            if state["n"] >= MAX_STEPS:
                state["truncated"] = True
                return tracer
            steps.append({
                "step": state["n"],
                "line": frame.f_lineno,
                "method": frame.f_code.co_name if frame.f_code.co_name != "<module>" else "main",
                "depth": depth_of(frame),
                "vars": collect_vars(frame),
            })
            state["n"] += 1
        return tracer

    real_stdout, real_stdin = sys.stdout, sys.stdin
    glb = {"__name__": "__main__", "__file__": user_file}
    err = None
    try:
        sys.stdin = open(stdin_file, "r")
        sys.stdout = open(progout_file, "w")
        sys.settrace(tracer)
        try:
            exec(code_obj, glb)
        finally:
            sys.settrace(None)
            sys.stdout.flush()
            sys.stdout.close()
            sys.stdin.close()
    except SystemExit:
        pass
    except BaseException as e:
        err = "%s: %s" % (type(e).__name__, e)
    finally:
        sys.stdout, sys.stdin = real_stdout, real_stdin

    print(json.dumps({
        "steps": steps,
        "truncated": state["truncated"],
        "stepCount": len(steps),
        "error": err,
    }))


def main():
    mode = sys.argv[1]
    user_file = sys.argv[2]
    with open(user_file, "r") as f:
        source = f.read()
    if mode == "check":
        do_check(source, user_file)
    elif mode == "trace":
        do_trace(source, user_file, sys.argv[3], sys.argv[4])


if __name__ == "__main__":
    main()
