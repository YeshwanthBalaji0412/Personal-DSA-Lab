const API_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.DSALAB_MODEL || "gpt-4o";

const SYSTEM = `You are a patient Data Structures & Algorithms tutor inside a learning IDE.
The student is a beginner (a few days into DSA) who learns best from concrete, line-by-line explanations with real values.

You are given: the problem (maybe), the student's source code (with line numbers), and a REAL execution trace captured by a debugger — every line that ran, in order, with the actual values of every variable at that moment. The trace is ground truth: never contradict it, never invent values.

Write an explanation with these sections in Markdown:

## What this code does
2-4 sentences: the overall idea / algorithm and its intuition.

## Line-by-line
Go through the meaningful lines in order. For each, explain WHAT it does and WHY, in plain language. Reference line numbers like \`L7\`.

## Step-by-step walkthrough (with real values)
This is the most important section. Narrate the execution as a story using the ACTUAL traced values. Show how key variables change across every iteration of loops, e.g.:
- "Iteration i=0: arr[0]=10, not equal to target 30, keep going."
- "Iteration i=2: arr[2]=30 == target → set idx=2, break."
For recursion, show the call stack growing/shrinking using the depth field.
Be concrete and exhaustive about the loop/recursion the student is trying to understand — that is the whole point.

## Complexity
Time and space complexity with a one-line justification.

Keep the tone encouraging and clear. Use short sentences. Prefer concrete numbers over abstract description.`;

/** Condense the raw trace so it fits the prompt without losing the loop story. */
function summarizeTrace(trace, maxSteps = 400) {
  if (!trace || !trace.steps) return "(no trace available)";
  const steps = trace.steps;
  const slice = steps.length > maxSteps ? steps.slice(0, maxSteps) : steps;
  const lines = slice.map((s) => {
    const vars = Object.entries(s.vars)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    return `#${s.step} L${s.line} ${s.method}(depth ${s.depth}): ${vars}`;
  });
  if (steps.length > maxSteps) lines.push(`... (${steps.length - maxSteps} more steps omitted)`);
  return lines.join("\n");
}

function withLineNumbers(code) {
  return code
    .split("\n")
    .map((l, i) => `${String(i + 1).padStart(3, " ")} | ${l}`)
    .join("\n");
}

export function hasApiKey(reqKey) {
  return Boolean(reqKey || process.env.OPENAI_API_KEY);
}

export async function explain({ language, code, problem, trace, programOutput, apiKey }) {
  const key = apiKey || process.env.OPENAI_API_KEY;
  if (!key) {
    const err = new Error("No OpenAI API key configured.");
    err.code = "NO_KEY";
    throw err;
  }

  const userContent = [
    problem ? `## Problem\n${problem}\n` : "",
    `## Language\n${language}\n`,
    `## Student's code (with line numbers)\n\`\`\`\n${withLineNumbers(code)}\n\`\`\`\n`,
    programOutput ? `## Program output\n\`\`\`\n${programOutput.trim()}\n\`\`\`\n` : "",
    `## Real execution trace (ground truth)\n${summarizeTrace(trace)}\n`,
    `\nNow explain this code to the student following your format.`,
  ].join("\n");

  const body = {
    model: MODEL,
    max_tokens: 4096,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: userContent },
    ],
  };

  const resp = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const text = await resp.text();
    const err = new Error(`OpenAI API error ${resp.status}: ${text.slice(0, 500)}`);
    err.code = "API_ERROR";
    throw err;
  }

  const data = await resp.json();
  const markdown = data.choices?.[0]?.message?.content || "";
  return { markdown, model: MODEL };
}
