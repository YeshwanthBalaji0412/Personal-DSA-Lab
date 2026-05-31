import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TRACER_DIR = path.join(__dirname, "tracer");
const PYTRACER = path.join(__dirname, "python", "pytracer.py");
const PYTHON = process.env.DSALAB_PYTHON || "python3";

const RUN_TIMEOUT_MS = 8000;     // per test-case execution
const TRACE_TIMEOUT_MS = 20000;  // tracing is slower (single-stepping)

/** Spawn a process, feed stdin, capture stdout/stderr, enforce a timeout. */
function exec(cmd, args, { input = "", cwd, timeout } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd });
    let stdout = "", stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeout);

    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: stderr + "\n" + err.message, code: -1, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut });
    });

    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

// ----------------------------------------------------------------------------
// Java language adapter
// ----------------------------------------------------------------------------

const java = {
  /** Find the file's public class name and the class that holds main(). */
  analyze(code) {
    const pub = code.match(/public\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_$][\w$]*)/);
    const firstClass = code.match(/\bclass\s+([A-Za-z_$][\w$]*)/);
    const fileClass = pub ? pub[1] : firstClass ? firstClass[1] : "Main";

    let launchClass = fileClass;
    const mainIdx = code.search(/static\s+(?:public\s+)?void\s+main\s*\(/);
    if (mainIdx >= 0) {
      const before = code.slice(0, mainIdx);
      const classes = [...before.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)];
      if (classes.length) launchClass = classes[classes.length - 1][1];
    }
    return { fileClass, launchClass };
  },

  /** Compile to a temp dir. Returns {ok, errors:[{line,column,message}], dir, launchClass}. */
  async compile(code) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dsalab-"));
    const { fileClass, launchClass } = java.analyze(code);
    const srcPath = path.join(dir, `${fileClass}.java`);
    await writeFile(srcPath, code, "utf8");

    // -g keeps the local variable table so the tracer can read variable names.
    const r = await exec("javac", ["-g", "-d", dir, srcPath], {
      cwd: dir,
      timeout: RUN_TIMEOUT_MS,
    });

    if (r.code === 0) return { ok: true, errors: [], dir, launchClass, fileClass };

    return { ok: false, errors: parseJavacErrors(r.stderr, `${fileClass}.java`), raw: r.stderr, dir, launchClass };
  },

  async run(dir, launchClass, input) {
    const r = await exec("java", ["-Xmx256m", "-cp", dir, launchClass], {
      cwd: dir,
      input,
      timeout: RUN_TIMEOUT_MS,
    });
    return r;
  },

  /** Single-step trace via the JDI tracer. Returns {steps, programOutput}. */
  async trace(dir, launchClass, input) {
    const stdinFile = path.join(dir, "__stdin.txt");
    const progOutFile = path.join(dir, "__progout.txt");
    await writeFile(stdinFile, input ?? "", "utf8");
    await writeFile(progOutFile, "", "utf8");

    const r = await exec("java", ["-Xmx256m", "-cp", TRACER_DIR, "Tracer", launchClass, dir, stdinFile, progOutFile], {
      cwd: dir,
      timeout: TRACE_TIMEOUT_MS,
    });

    let programOutput = "";
    if (existsSync(progOutFile)) programOutput = await readFile(progOutFile, "utf8");

    let trace = { steps: [], truncated: false, stepCount: 0 };
    try {
      trace = JSON.parse(r.stdout);
    } catch {
      return { ok: false, error: "Tracer failed: " + (r.stderr || r.stdout).slice(0, 2000), programOutput };
    }
    return { ok: true, ...trace, programOutput, timedOut: r.timedOut };
  },
};

// ----------------------------------------------------------------------------
// Python language adapter
// ----------------------------------------------------------------------------

const python = {
  /** "Compile" = a syntax check via pytracer.py. Returns {ok, errors, dir, launchClass}. */
  async compile(code) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dsalab-"));
    const srcPath = path.join(dir, "main.py");
    await writeFile(srcPath, code, "utf8");

    const r = await exec(PYTHON, [PYTRACER, "check", srcPath], { cwd: dir, timeout: RUN_TIMEOUT_MS });
    let parsed;
    try { parsed = JSON.parse(r.stdout); } catch { parsed = null; }

    if (parsed && parsed.ok) return { ok: true, errors: [], dir, launchClass: "main.py" };
    if (parsed && parsed.error) {
      return {
        ok: false,
        dir,
        launchClass: "main.py",
        errors: [{ line: parsed.error.line, column: parsed.error.column, severity: "error", message: parsed.error.message }],
      };
    }
    return { ok: false, dir, launchClass: "main.py", errors: [{ line: 1, column: 1, severity: "error", message: (r.stderr || "Syntax check failed").split("\n")[0] }], raw: r.stderr };
  },

  async run(dir, _launchClass, input) {
    return exec(PYTHON, ["main.py"], { cwd: dir, input, timeout: RUN_TIMEOUT_MS });
  },

  async trace(dir, _launchClass, input) {
    const stdinFile = path.join(dir, "__stdin.txt");
    const progOutFile = path.join(dir, "__progout.txt");
    await writeFile(stdinFile, input ?? "", "utf8");
    await writeFile(progOutFile, "", "utf8");

    const r = await exec(PYTHON, [PYTRACER, "trace", path.join(dir, "main.py"), stdinFile, progOutFile], {
      cwd: dir,
      timeout: TRACE_TIMEOUT_MS,
    });

    let programOutput = "";
    if (existsSync(progOutFile)) programOutput = await readFile(progOutFile, "utf8");

    let trace = { steps: [], truncated: false, stepCount: 0 };
    try {
      trace = JSON.parse(r.stdout);
    } catch {
      return { ok: false, error: "Tracer failed: " + (r.stderr || r.stdout).slice(0, 2000), programOutput };
    }
    return { ok: true, ...trace, programOutput, timedOut: r.timedOut };
  },
};

/** Parse `File.java:LINE: error: message` diagnostics from javac. */
function parseJavacErrors(stderr, fileName) {
  const errors = [];
  const lines = stderr.split("\n");
  const re = new RegExp(`${fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\d+):\\s*(error|warning):\\s*(.*)`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) {
      // The caret line (^) two lines down tells us the column.
      let column = 1;
      const caretLine = lines[i + 2];
      if (caretLine && caretLine.includes("^")) column = caretLine.indexOf("^") + 1;
      errors.push({
        line: parseInt(m[1], 10),
        column,
        severity: m[2],
        message: m[3].trim(),
      });
    }
  }
  if (errors.length === 0 && stderr.trim()) {
    errors.push({ line: 1, column: 1, severity: "error", message: stderr.trim().split("\n")[0] });
  }
  return errors;
}

// ----------------------------------------------------------------------------
// Public API (language-dispatched; only java implemented for now)
// ----------------------------------------------------------------------------

const adapters = { java, python };

export function supports(language) {
  return Boolean(adapters[language]);
}

/** Compile + run every test case. */
export async function runTests(language, code, tests) {
  const ad = adapters[language];
  if (!ad) return { compile: { ok: false, errors: [{ line: 1, column: 1, message: `Unsupported language: ${language}` }] } };

  const c = await ad.compile(code);
  if (!c.ok) {
    await cleanup(c.dir);
    return { compile: { ok: false, errors: c.errors, raw: c.raw } };
  }

  const results = [];
  for (const t of tests) {
    const r = await ad.run(c.dir, c.launchClass, t.input ?? "");
    const actual = (r.stdout ?? "").replace(/\r/g, "");
    const expected = (t.expected ?? "").replace(/\r/g, "");
    const pass = normalize(actual) === normalize(expected) && !r.timedOut && !r.stderr.trim();
    results.push({
      name: t.name ?? null,
      input: t.input ?? "",
      expected,
      actual,
      stderr: r.stderr,
      timedOut: r.timedOut,
      runtimeError: parseRuntimeError(r.stderr, language),
      pass,
    });
  }

  await cleanup(c.dir);
  return { compile: { ok: true }, results };
}

/** Compile + trace a single input. */
export async function traceRun(language, code, input) {
  const ad = adapters[language];
  if (!ad) return { compile: { ok: false, errors: [{ line: 1, message: `Unsupported language: ${language}` }] } };

  const c = await ad.compile(code);
  if (!c.ok) {
    await cleanup(c.dir);
    return { compile: { ok: false, errors: c.errors, raw: c.raw } };
  }

  const t = await ad.trace(c.dir, c.launchClass, input ?? "");
  await cleanup(c.dir);
  if (!t.ok) return { compile: { ok: true }, trace: { ok: false, error: t.error }, programOutput: t.programOutput };
  return {
    compile: { ok: true },
    trace: { ok: true, steps: t.steps, truncated: t.truncated, stepCount: t.stepCount },
    programOutput: t.programOutput,
  };
}

/** Extract the offending line number + message from a runtime error, if any. */
function parseRuntimeError(stderr, language) {
  if (!stderr || !stderr.trim()) return null;
  const lines = stderr.split("\n").filter((l) => l.trim());

  if (language === "python") {
    // Last non-empty line is "ExceptionType: message".
    const message = lines[lines.length - 1] || stderr.trim();
    // Last "File "...main.py", line N" in the traceback points at the user's code.
    const matches = [...stderr.matchAll(/File "[^"]*main\.py", line (\d+)/g)];
    const line = matches.length ? parseInt(matches[matches.length - 1][1], 10) : null;
    return { message: message.trim(), line };
  }

  // Java: "at Main.main(Main.java:12)"
  const head = lines.find((l) => l.includes("Exception") || l.includes("Error")) || lines[0];
  const m = stderr.match(/\(([A-Za-z_$][\w$]*\.java):(\d+)\)/);
  return { message: head.trim(), line: m ? parseInt(m[2], 10) : null };
}

function normalize(s) {
  return s.split("\n").map((l) => l.trimEnd()).join("\n").trim();
}

async function cleanup(dir) {
  if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
}
