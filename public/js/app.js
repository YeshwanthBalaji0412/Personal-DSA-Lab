// ---------------------------------------------------------------------------
// DSA Lab front-end
// ---------------------------------------------------------------------------

const STARTER = {
  java: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int[] arr = new int[n];
        for (int i = 0; i < n; i++) {
            arr[i] = sc.nextInt();
        }
        int target = sc.nextInt();

        int idx = -1;
        for (int i = 0; i < n; i++) {
            if (arr[i] == target) {
                idx = i;
                break;
            }
        }
        System.out.println(idx);
    }
}
`,
  python: `n = int(input())
arr = list(map(int, input().split()))
target = int(input())

idx = -1
for i in range(n):
    if arr[i] == target:
        idx = i
        break
print(idx)
`,
};

const DEFAULT_TESTS = [
  { name: "found", input: "5\n10 20 30 40 50\n30\n", expected: "2" },
  { name: "not found", input: "3\n1 2 3\n9\n", expected: "-1" },
];

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("dsalab:" + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem("dsalab:" + k, JSON.stringify(v)); },
};

let editor;
let state = {
  tests: store.get("tests", DEFAULT_TESTS),
  trace: null,
  stepIdx: 0,
  playTimer: null,
  decorations: [],
};

// ---------------------------------------------------------------------------
// Monaco
// ---------------------------------------------------------------------------
require.config({ paths: { vs: "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.45.0/min/vs" } });
const codeKey = (l) => "code:" + l;
function loadCode(l) { return store.get(codeKey(l), STARTER[l] || ""); }

require(["vs/editor/editor.main"], () => {
  const startLang = store.get("lang", "java");
  $("#language").value = startLang;
  editor = monaco.editor.create($("#editor"), {
    value: loadCode(startLang),
    language: startLang,
    theme: "vs-dark",
    fontSize: 14,
    minimap: { enabled: false },
    glyphMargin: true,
    automaticLayout: true,
    scrollBeyondLastLine: false,
    tabSize: 4,
    insertSpaces: true,
  });
  editor.onDidChangeModelContent(() => {
    store.set(codeKey(lang()), editor.getValue());
    setStatus("Edited — Run to recompile.", "");
    clearMarkers();
  });
  $("#problem").value = store.get("problem", "");
  init();
});

// Switch the editor language + restore that language's saved code.
function onLanguageChange() {
  const l = lang();
  store.set("lang", l);
  monaco.editor.setModelLanguage(editor.getModel(), l);
  editor.setValue(loadCode(l));
  state.trace = null;
  clearMarkers();
  setStatus(`Switched to ${l}.`, "");
}

// ---------------------------------------------------------------------------
// Init wiring
// ---------------------------------------------------------------------------
function init() {
  renderTests();
  refreshWalkInputs();

  $("#problem").addEventListener("input", (e) => store.set("problem", e.target.value));
  $("#language").addEventListener("change", onLanguageChange);

  $$(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

  $("#add-test").addEventListener("click", () => {
    state.tests.push({ name: "case " + (state.tests.length + 1), input: "", expected: "" });
    saveTests(); renderTests(); refreshWalkInputs();
  });

  $("#btn-run").addEventListener("click", runTests);
  $("#btn-trace").addEventListener("click", () => { switchTab("walk"); runTrace(); });
  $("#btn-explain").addEventListener("click", runExplain);
  $("#walk-run").addEventListener("click", runTrace);

  // Walkthrough controls
  $("#walk-slider").addEventListener("input", (e) => gotoStep(+e.target.value));
  $("#walk-first").addEventListener("click", () => gotoStep(0));
  $("#walk-prev").addEventListener("click", () => gotoStep(state.stepIdx - 1));
  $("#walk-next").addEventListener("click", () => gotoStep(state.stepIdx + 1));
  $("#walk-last").addEventListener("click", () => gotoStep(state.trace.steps.length - 1));
  $("#walk-play").addEventListener("click", togglePlay);

  // Settings
  $("#btn-settings").addEventListener("click", () => { $("#api-key").value = store.get("apiKey", ""); $("#settings-modal").classList.remove("hidden"); });
  $("#settings-close").addEventListener("click", () => $("#settings-modal").classList.add("hidden"));
  $("#settings-save").addEventListener("click", () => { store.set("apiKey", $("#api-key").value.trim()); $("#settings-modal").classList.add("hidden"); });
}

function switchTab(name) {
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  $$(".panel").forEach((p) => p.classList.toggle("active", p.dataset.panel === name));
}

function setStatus(msg, kind) {
  const el = $("#editor-status");
  el.textContent = msg;
  el.className = "editor-status " + (kind || "");
}

// ---------------------------------------------------------------------------
// Test cases
// ---------------------------------------------------------------------------
function saveTests() { store.set("tests", state.tests); }

function renderTests() {
  const list = $("#tests-list");
  list.innerHTML = "";
  state.tests.forEach((tc, i) => {
    const div = document.createElement("div");
    div.className = "test-case";
    div.innerHTML = `
      <div class="tc-head">
        <input class="tc-name" value="${escapeHtml(tc.name || "case " + (i + 1))}" data-i="${i}" data-f="name" />
        <button class="tc-del" data-i="${i}" title="Remove">✕</button>
      </div>
      <div class="tc-grid">
        <div><label>Input (stdin)</label><textarea data-i="${i}" data-f="input">${escapeHtml(tc.input)}</textarea></div>
        <div><label>Expected output</label><textarea data-i="${i}" data-f="expected">${escapeHtml(tc.expected)}</textarea></div>
      </div>`;
    list.appendChild(div);
  });
  list.querySelectorAll("input, textarea").forEach((el) => {
    el.addEventListener("input", (e) => {
      const { i, f } = e.target.dataset;
      state.tests[i][f] = e.target.value;
      saveTests();
      if (f === "name" || f === "input") refreshWalkInputs();
    });
  });
  list.querySelectorAll(".tc-del").forEach((b) =>
    b.addEventListener("click", (e) => {
      state.tests.splice(+e.target.dataset.i, 1);
      saveTests(); renderTests(); refreshWalkInputs();
    })
  );
}

function refreshWalkInputs() {
  const sel = $("#walk-input");
  if (!sel) return;
  sel.innerHTML = "";
  state.tests.forEach((tc, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `Test: ${tc.name || "case " + (i + 1)}`;
    sel.appendChild(o);
  });
  const custom = document.createElement("option");
  custom.value = "custom";
  custom.textContent = "— custom (first test's input) —";
  sel.appendChild(custom);
}

// ---------------------------------------------------------------------------
// Run tests
// ---------------------------------------------------------------------------
async function runTests() {
  switchTab("results");
  clearMarkers();
  setStatus("Compiling & running…", "");
  $("#results-list").innerHTML = `<div class="empty"><span class="spinner"></span> Running ${state.tests.length} test case(s)…</div>`;
  $("#btn-run").disabled = true;

  try {
    const res = await api("/api/run", { language: lang(), code: editor.getValue(), tests: state.tests });
    if (!res.compile.ok) { showCompileError(res.compile); return; }
    renderResults(res.results);
  } catch (e) {
    $("#results-list").innerHTML = `<div class="compile-error">Request failed: ${escapeHtml(e.message)}</div>`;
  } finally {
    $("#btn-run").disabled = false;
  }
}

function renderResults(results) {
  const passed = results.filter((r) => r.pass).length;
  const all = results.length;
  setStatus(`${passed}/${all} test cases passed.`, passed === all ? "ok" : "err");
  const badge = $("#results-badge");
  badge.textContent = `${passed}/${all}`;
  badge.className = "badge " + (passed === all ? "pass" : "fail");

  const list = $("#results-list");
  list.innerHTML = "";
  if (passed === all) {
    const banner = document.createElement("div");
    banner.className = "result pass";
    banner.innerHTML = `<div class="r-head"><span class="tag pass">ALL PASSED 🎉</span> Now hit <b>Trace &amp; Walkthrough</b> or <b>Explain</b> to learn the code.</div>`;
    list.appendChild(banner);
  }
  results.forEach((r, i) => {
    const div = document.createElement("div");
    div.className = "result " + (r.pass ? "pass" : "fail");
    let body = `<div class="r-head"><span class="tag ${r.pass ? "pass" : "fail"}">${r.pass ? "PASS" : "FAIL"}</span> ${escapeHtml(r.name || "case " + (i + 1))}</div>`;
    if (r.runtimeError) {
      body += `<div class="lbl">Runtime error${r.runtimeError.line ? ` (line ${r.runtimeError.line})` : ""}:</div>`;
      body += `<pre class="err-text">${escapeHtml(r.runtimeError.message)}</pre>`;
      if (r.runtimeError.line) {
        setMarker(r.runtimeError.line, r.runtimeError.message, "error");
      }
    }
    if (r.timedOut) body += `<pre class="err-text">⏱ Timed out (possible infinite loop).</pre>`;
    if (!r.pass && !r.runtimeError) {
      body += `<div class="lbl">Expected:</div><pre>${escapeHtml(r.expected) || "<em>(empty)</em>"}</pre>`;
      body += `<div class="lbl">Got:</div><pre>${escapeHtml(r.actual) || "<em>(empty)</em>"}</pre>`;
    }
    if (r.stderr && r.stderr.trim() && !r.runtimeError) {
      body += `<div class="lbl">stderr:</div><pre class="err-text">${escapeHtml(r.stderr.trim())}</pre>`;
    }
    div.innerHTML = body;
    list.appendChild(div);
  });
}

function showCompileError(compile) {
  setStatus("Compile error.", "err");
  $("#results-badge").textContent = "✕";
  $("#results-badge").className = "badge fail";
  const list = $("#results-list");
  list.innerHTML = `<div class="compile-error"><b>Compilation failed.</b> Click a line number to jump there.</div>`;
  compile.errors.forEach((er) => {
    const div = document.createElement("div");
    div.className = "compile-error";
    div.innerHTML = `<span class="ce-line" data-line="${er.line}">Line ${er.line}${er.column ? ":" + er.column : ""}</span> — ${escapeHtml(er.message)}`;
    div.querySelector(".ce-line").addEventListener("click", () => jumpTo(er.line, er.column));
    list.appendChild(div);
    setMarker(er.line, er.message, er.severity || "error", er.column);
  });
}

// ---------------------------------------------------------------------------
// Monaco markers (red squiggles) + navigation
// ---------------------------------------------------------------------------
function setMarker(line, message, severity, column = 1) {
  const model = editor.getModel();
  const existing = monaco.editor.getModelMarkers({ resource: model.uri });
  monaco.editor.setModelMarkers(model, "dsalab", [
    ...existing,
    {
      startLineNumber: line, endLineNumber: line,
      startColumn: column, endColumn: column + 1,
      message,
      severity: severity === "warning" ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
    },
  ]);
}
function clearMarkers() {
  if (!editor) return;
  monaco.editor.setModelMarkers(editor.getModel(), "dsalab", []);
}
function jumpTo(line, column = 1) {
  editor.revealLineInCenter(line);
  editor.setPosition({ lineNumber: line, column });
  editor.focus();
}

// ---------------------------------------------------------------------------
// Trace + walkthrough
// ---------------------------------------------------------------------------
function chosenInput() {
  const sel = $("#walk-input").value;
  if (sel === "custom" || sel === "") return state.tests[0]?.input ?? "";
  return state.tests[+sel]?.input ?? "";
}

async function runTrace() {
  switchTab("walk");
  clearMarkers();
  $("#walk-empty").classList.remove("hidden");
  $("#walk-empty").innerHTML = `<span class="spinner"></span> Tracing execution…`;
  $("#walk-body").classList.add("hidden");
  try {
    const res = await api("/api/trace", { language: lang(), code: editor.getValue(), input: chosenInput() });
    if (!res.compile.ok) {
      $("#walk-empty").innerHTML = "";
      switchTab("results"); showCompileError(res.compile); return;
    }
    if (!res.trace || !res.trace.ok) {
      $("#walk-empty").textContent = "Trace failed: " + (res.trace?.error || "unknown error");
      return;
    }
    state.trace = res.trace;
    state.programOutput = res.programOutput || "";
    state.hasRecursion = state.trace.steps.some((s) => s.depth > 1);
    if (!state.trace.steps.length) {
      $("#walk-empty").textContent = "No steps were traced (did the program run any of your code?).";
      return;
    }
    $("#walk-empty").classList.add("hidden");
    $("#walk-body").classList.remove("hidden");
    const slider = $("#walk-slider");
    slider.max = state.trace.steps.length - 1;
    $("#walk-total").textContent = state.trace.steps.length;
    const trunc = $("#walk-truncated");
    if (state.trace.truncated) { trunc.classList.remove("hidden"); trunc.textContent = `⚠ Trace capped at ${state.trace.stepCount} steps (long run).`; }
    else trunc.classList.add("hidden");
    gotoStep(0);
  } catch (e) {
    $("#walk-empty").textContent = "Request failed: " + e.message;
  }
}

function gotoStep(idx) {
  if (!state.trace) return;
  const steps = state.trace.steps;
  idx = Math.max(0, Math.min(idx, steps.length - 1));
  state.stepIdx = idx;
  const step = steps[idx];
  const prev = idx > 0 ? steps[idx - 1] : null;

  $("#walk-slider").value = idx;
  $("#walk-stepno").textContent = idx + 1;
  $("#walk-line").textContent = step.line;
  $("#walk-method").textContent = step.method + "()";
  $("#walk-depth").textContent = step.depth;

  highlightLine(step.line);
  renderNarration(prev, step);
  const ptrs = renderViz(step, prev);     // arrays/grids with pointers + changed cells
  renderVars(step, prev, ptrs);           // scalars / objects (arrays are shown above)
  renderStack(steps, idx);
  $("#walk-output").textContent = state.programOutput || "(no output)";
}

// --- "What changed this step" narration -------------------------------------
function renderNarration(prev, step) {
  const host = $("#walk-narration");
  const parts = [];

  if (prev) {
    if (step.depth > prev.depth) parts.push(`<span class="call">↳ called ${escapeHtml(step.method)}()</span>`);
    else if (step.depth < prev.depth) parts.push(`<span class="ret">↰ returned into ${escapeHtml(step.method)}()</span>`);
  } else {
    parts.push(`<span class="nar-line">Execution starts.</span>`);
  }

  // Scalar variable changes.
  for (const [k, v] of Object.entries(step.vars)) {
    if (parseArray(v)) continue; // array element changes handled below
    const old = prev ? prev.vars[k] : undefined;
    if (old === v) continue;
    if (old === undefined) parts.push(chip(k, null, v));
    else parts.push(chip(k, old, v));
  }

  // Array element changes (arr[i]: old → new).
  for (const [k, v] of Object.entries(step.vars)) {
    const cur = parseArray(v);
    if (!cur) continue;
    const old = prev ? parseArray(prev.vars[k]) : null;
    if (!old) continue;
    for (let i = 0; i < cur.length; i++) {
      if (old[i] !== undefined && old[i] !== cur[i]) parts.push(chip(`${k}[${i}]`, old[i], cur[i]));
    }
  }

  host.innerHTML = parts.length ? parts.join(" ") : `<span class="nar-line">Line ${step.line} executes.</span>`;

  function chip(name, from, to) {
    if (from == null) return `<span class="chip"><b>${escapeHtml(name)}</b> = <span class="to">${escapeHtml(to)}</span></span>`;
    return `<span class="chip"><b>${escapeHtml(name)}</b><span class="arrow">:</span><span class="from">${escapeHtml(from)}</span><span class="arrow">→</span><span class="to">${escapeHtml(to)}</span></span>`;
  }
}

// --- Array / grid visualization ---------------------------------------------
function renderViz(step, prev) {
  const host = $("#walk-viz");
  host.innerHTML = "";
  const ints = intVars(step.vars);
  const ptrNames = new Set();
  let any = false;

  for (const [name, val] of Object.entries(step.vars)) {
    const arr = parseArray(val);
    if (!arr || arr.length === 0) continue;
    any = true;
    const prevArr = prev ? parseArray(prev.vars[name]) : null;
    const is2D = arr.every((e) => parseArray(e));
    if (is2D) host.appendChild(renderGrid(name, arr, prevArr));
    else host.appendChild(renderRow(name, arr, prevArr, ints, ptrNames));
  }

  $("#walk-viz-section").classList.toggle("hidden", !any);
  return ptrNames;
}

function renderRow(name, arr, prevArr, ints, ptrNames) {
  // Which int variables point into this array? (value is a valid index)
  const pointers = Object.entries(ints).filter(([, v]) => v >= 0 && v < arr.length);
  pointers.forEach(([n]) => ptrNames.add(n));
  const colorOf = {};
  pointers.forEach(([n], i) => (colorOf[n] = "p" + (i % 6)));

  const wrap = document.createElement("div");
  wrap.className = "arr";
  const cells = arr
    .map((el, i) => {
      const changed = prevArr && prevArr[i] !== undefined && prevArr[i] !== el;
      const here = pointers.filter(([, v]) => v === i);
      const pointed = here.length ? " pointed" : "";
      const faded = /^…/.test(el) ? " faded" : "";
      const ptrLabels = here
        .map(([n]) => `<span class="ptr ${colorOf[n]}"><span class="ar">▼</span>${escapeHtml(n)}</span>`)
        .join("");
      return `<div class="cell-col">
        <div class="cell-idx">${i}</div>
        <div class="cell${changed ? " changed" : ""}${pointed}${faded}">${escapeHtml(el)}</div>
        <div class="cell-ptr">${ptrLabels}</div>
      </div>`;
    })
    .join("");
  wrap.innerHTML = `<div class="arr-name">${escapeHtml(name)} (length ${arr.length})</div><div class="arr-cells">${cells}</div>`;
  return wrap;
}

function renderGrid(name, rows, prevRows) {
  const wrap = document.createElement("div");
  wrap.className = "arr";
  const rowsHtml = rows
    .map((rowStr, r) => {
      const row = parseArray(rowStr) || [];
      const prevRow = prevRows && prevRows[r] ? parseArray(prevRows[r]) : null;
      const cells = row
        .map((el, c) => {
          const changed = prevRow && prevRow[c] !== undefined && prevRow[c] !== el;
          return `<div class="cell${changed ? " changed" : ""}">${escapeHtml(el)}</div>`;
        })
        .join("");
      return `<div class="grid-row">${cells}</div>`;
    })
    .join("");
  wrap.innerHTML = `<div class="arr-name">${escapeHtml(name)} (${rows.length} rows)</div><div class="grid-rows">${rowsHtml}</div>`;
  return wrap;
}

// --- Scalar / object variables table ----------------------------------------
function renderVars(step, prev, ptrNames) {
  const tbody = $("#walk-vars");
  tbody.innerHTML = "";
  const entries = Object.entries(step.vars).filter(([, v]) => !parseArray(v));
  if (!entries.length) {
    tbody.innerHTML = `<tr><td class="v" style="color:var(--fg-dim)">(only arrays in scope — see above)</td></tr>`;
    return;
  }
  entries.forEach(([k, v]) => {
    const changed = !prev || prev.vars[k] !== v;
    const tr = document.createElement("tr");
    if (changed) tr.className = "changed";
    const tag = ptrNames && ptrNames.has(k) ? ' <span style="color:var(--accent);font-size:10px">▼ ptr</span>' : "";
    tr.innerHTML = `<td class="k">${escapeHtml(k)}${tag}</td><td class="v">${escapeHtml(v)}</td>`;
    tbody.appendChild(tr);
  });
}

// --- Call stack (reconstructed by replaying the trace up to this step) -------
function renderStack(steps, idx) {
  const section = $("#walk-stack-section");
  if (!state.hasRecursion) { section.classList.add("hidden"); return; }
  section.classList.remove("hidden");

  const stack = [];
  for (let s = 0; s <= idx; s++) {
    const st = steps[s];
    while (stack.length > st.depth) stack.pop();
    while (stack.length < st.depth) stack.push({ method: st.method, depth: stack.length + 1, vars: {} });
    stack[st.depth - 1] = { method: st.method, depth: st.depth, vars: st.vars };
  }

  const host = $("#walk-stack");
  host.innerHTML = stack
    .map((f, i) => {
      const top = i === stack.length - 1;
      const vars = Object.entries(f.vars)
        .filter(([, v]) => !parseArray(v) || v.length < 30)
        .map(([k, v]) => `<span class="fv"><span class="fk">${escapeHtml(k)}=</span>${escapeHtml(v)}</span>`)
        .join("");
      return `<div class="frame${top ? " top" : ""}">
        <div class="f-head">${escapeHtml(f.method)}() <span class="f-depth">depth ${f.depth}</span></div>
        <div class="f-vars">${vars || "<span class=\"fk\">(no locals yet)</span>"}</div>
      </div>`;
    })
    .join("");
}

// --- helpers for the visualization ------------------------------------------
function parseArray(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const inner = s.slice(1, -1);
  if (inner.trim() === "") return [];
  const out = [];
  let depth = 0, cur = "";
  for (const ch of inner) {
    if (ch === "[") { depth++; cur += ch; }
    else if (ch === "]") { depth--; cur += ch; }
    else if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  if (cur.trim() !== "") out.push(cur.trim());
  return out;
}

function intVars(vars) {
  const m = {};
  for (const [k, v] of Object.entries(vars)) {
    if (/^-?\d+$/.test(v)) m[k] = parseInt(v, 10);
  }
  return m;
}

function highlightLine(line) {
  if (!editor) return;
  editor.revealLineInCenterIfOutsideViewport(line);
  state.decorations = editor.deltaDecorations(state.decorations, [
    {
      range: new monaco.Range(line, 1, line, 1),
      options: {
        isWholeLine: true,
        className: "walk-line-highlight",
        glyphMarginClassName: "walk-line-glyph",
      },
    },
  ]);
}

function togglePlay() {
  if (state.playTimer) {
    clearInterval(state.playTimer);
    state.playTimer = null;
    $("#walk-play").textContent = "▶ Play";
    return;
  }
  $("#walk-play").textContent = "⏸ Pause";
  state.playTimer = setInterval(() => {
    if (state.stepIdx >= state.trace.steps.length - 1) { togglePlay(); return; }
    gotoStep(state.stepIdx + 1);
  }, 600);
}

// ---------------------------------------------------------------------------
// Explain
// ---------------------------------------------------------------------------
async function runExplain() {
  switchTab("explain");
  const body = $("#explain-body");
  body.classList.remove("empty");
  body.innerHTML = `<span class="spinner"></span> Asking Claude for a line-by-line explanation…`;

  // Trace first if we haven't, so the explanation is grounded in real values.
  if (!state.trace) {
    try {
      const res = await api("/api/trace", { language: lang(), code: editor.getValue(), input: chosenInput() });
      if (res.compile.ok && res.trace?.ok) { state.trace = res.trace; state.programOutput = res.programOutput; }
    } catch { /* explain can still proceed without a trace */ }
  }

  try {
    const res = await api("/api/explain", {
      language: lang(),
      code: editor.getValue(),
      problem: $("#problem").value,
      trace: state.trace,
      programOutput: state.programOutput || "",
      apiKey: store.get("apiKey", ""),
    });
    body.innerHTML = renderMarkdown(res.markdown);
  } catch (e) {
    if (e.code === "NO_KEY") {
      body.innerHTML = `<div class="warn">No OpenAI API key set. Open ⚙ <b>Settings</b> and paste your key (or set <code>OPENAI_API_KEY</code> on the server).</div>`;
    } else {
      body.innerHTML = `<div class="warn">Explanation failed: ${escapeHtml(e.message)}</div>`;
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function lang() { return $("#language").value; }

async function api(path, payload) {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(data.error || `HTTP ${r.status}`); err.code = data.code; throw err; }
  return data;
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Minimal, self-contained Markdown → HTML (no external library).
// Handles headings, **bold**, `code`, fenced code blocks, and -/1. lists.
function renderMarkdown(md) {
  const lines = String(md ?? "").replace(/\r/g, "").split("\n");
  let html = "";
  let listType = null;      // "ul" | "ol" | null
  let inCode = false;
  let codeBuf = [];

  const inline = (t) =>
    escapeHtml(t)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");

  const closeList = () => { if (listType) { html += `</${listType}>`; listType = null; } };
  const openList = (t) => { if (listType !== t) { closeList(); html += `<${t}>`; listType = t; } };

  for (const raw of lines) {
    if (raw.trim().startsWith("```")) {
      if (!inCode) { closeList(); inCode = true; codeBuf = []; }
      else { html += `<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`; inCode = false; }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }

    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^(#{1,6})\s+(.*)/))) {
      closeList();
      const level = Math.min(m[1].length, 3) + 1; // # -> h2, ## -> h2.. keep it compact
      const tag = level <= 2 ? "h2" : "h3";
      html += `<${tag}>${inline(m[2])}</${tag}>`;
    } else if ((m = line.match(/^\s*[-*]\s+(.*)/))) {
      openList("ul");
      html += `<li>${inline(m[1])}</li>`;
    } else if ((m = line.match(/^\s*\d+\.\s+(.*)/))) {
      openList("ol");
      html += `<li>${inline(m[1])}</li>`;
    } else if (line.trim() === "") {
      closeList();
    } else {
      closeList();
      html += `<p>${inline(line)}</p>`;
    }
  }
  if (inCode) html += `<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`;
  closeList();
  return html;
}
