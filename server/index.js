import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { runTests, traceRun, supports } from "./runner.js";
import { explain, hasApiKey } from "./explain.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const TRACER_DIR = path.join(__dirname, "tracer");
const PORT = process.env.PORT || 5173;

// Ensure the JDI tracer is compiled before we accept requests.
function ensureTracer() {
  if (existsSync(path.join(TRACER_DIR, "Tracer.class"))) return;
  console.log("Compiling Java tracer…");
  const r = spawnSync("javac", ["Tracer.java"], { cwd: TRACER_DIR, encoding: "utf8" });
  if (r.status !== 0) {
    console.error("Failed to compile Tracer.java:\n", r.stderr);
    process.exit(1);
  }
}

const app = express();
app.use(express.json({ limit: "2mb" }));

// Password gate for public deployments. If APP_PASSWORD is set, every request
// (except the health check) requires HTTP Basic auth. Unset = open (local dev).
const APP_PASSWORD = process.env.APP_PASSWORD;
if (APP_PASSWORD) {
  app.use((req, res, next) => {
    if (req.path === "/api/health") return next();
    const hdr = req.headers.authorization || "";
    const [scheme, encoded] = hdr.split(" ");
    if (scheme === "Basic" && encoded) {
      const [, pass] = Buffer.from(encoded, "base64").toString().split(":");
      if (pass === APP_PASSWORD) return next();
    }
    res.set("WWW-Authenticate", 'Basic realm="DSA Lab"');
    return res.status(401).send("Authentication required.");
  });
  console.log("Password protection: ON");
}

app.use(express.static(PUBLIC_DIR));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    languages: { java: supports("java"), python: supports("python") },
    aiConfigured: hasApiKey(),
  });
});

// Compile + run all test cases.
app.post("/api/run", async (req, res) => {
  const { language = "java", code = "", tests = [] } = req.body || {};
  try {
    const result = await runTests(language, code, tests);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

// Compile + single-step trace one input.
app.post("/api/trace", async (req, res) => {
  const { language = "java", code = "", input = "" } = req.body || {};
  try {
    const result = await traceRun(language, code, input);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

// AI line-by-line explanation built on the real trace.
app.post("/api/explain", async (req, res) => {
  const { language = "java", code = "", problem = "", trace = null, programOutput = "", apiKey = "" } = req.body || {};
  try {
    const result = await explain({ language, code, problem, trace, programOutput, apiKey });
    res.json(result);
  } catch (err) {
    const status = err.code === "NO_KEY" ? 400 : 502;
    res.status(status).json({ error: String(err.message || err), code: err.code || "ERROR" });
  }
});

ensureTracer();
app.listen(PORT, () => {
  console.log(`\n  DSA Lab running →  http://localhost:${PORT}\n`);
});
