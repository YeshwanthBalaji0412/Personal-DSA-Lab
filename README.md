# DSA Lab

A personal IDE for learning Data Structures & Algorithms. Paste a problem, write a
solution, run test cases, and — once it works — step through your code line by line
with the **real** value of every variable at every iteration, plus an AI tutor that
explains it. No more bouncing between takeuforward and ChatGPT.

## What it does

1. **Write code** in a real editor (Monaco — the VS Code editor) with syntax highlighting.
2. **Run test cases** — each case feeds an input to stdin and checks the output.
   - Compile errors and runtime errors are shown **with the exact line number** and
     drawn as red squiggles in the editor. Click a line number to jump to it.
3. **Trace & Walkthrough** — a real debugger (JDI) single-steps through your code and
   records the actual value of every variable at every line. Scrub through it with a
   slider or hit Play. Changed variables are highlighted each step. Recursion shows
   call depth.
4. **Explain** — sends your code + the real trace to Claude, which writes a
   beginner-friendly, line-by-line explanation grounded in the actual traced values
   (every loop iteration, the call stack, complexity).

## Requirements

- **Java (JDK with `javac`)** — already detected: Temurin 25.
- **Node.js** — already detected: v25.
- (Optional) An **OpenAI API key** for the Explain feature.

## Run it

```bash
cd dsa-lab
npm install        # first time only
npm start
```

Then open **http://localhost:5173**.

## The Explain feature (optional)

It needs an OpenAI API key. Either:

- Click ⚙ **Settings** in the app and paste your key (stored only in your browser), **or**
- Start the server with the key in the environment:
  ```bash
  OPENAI_API_KEY=sk-... npm start
  ```

You can change the model with `DSALAB_MODEL` (default `gpt-4o`).

## How to use it for practice

1. Paste the problem into the **Problem** box.
2. Write your solution. Read input from **stdin**, print the answer to **stdout**
   (the same style as competitive judges / takeuforward).
3. Add **test cases** (input + expected output) on the right.
4. Hit **▶ Run Tests**. Fix any errors (they point at the line).
5. Once all pass, hit **🔎 Trace & Walkthrough** to watch it execute step by step,
   and **💡 Explain** for the full written explanation.

> **Tip:** write loop bodies on their own lines (not `for(...){ x++; }` on one line).
> The step-tracer works at line granularity, so multi-line bodies let you watch every
> single iteration — which is the whole point.

## Project layout

```
dsa-lab/
├─ server/
│  ├─ index.js        Express server + API routes
│  ├─ runner.js       compile / run-tests / trace (language-dispatched)
│  ├─ explain.js      Claude API call over code + trace
│  └─ tracer/
│     └─ Tracer.java  JDI step-tracer (records per-line variable values)
└─ public/            front-end (Monaco editor + UI)
```

## Roadmap

- [x] Java: run, test, trace, explain
- [x] Python: run, test, trace, explain (trace uses `sys.settrace`)
- [x] Visual walkthrough: array cells + pointers, changed-cell highlight, call stack
- [ ] Save/load problems as a personal problem set
```
