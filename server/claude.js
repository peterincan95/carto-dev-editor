// Runs Claude Code headless (`claude -p`) for the editor's AI requests: one
// process per request, the prompt on stdin, the answer as JSON matching a
// schema. It runs in the project's folder with the user's own sign-in and
// settings (so their CLAUDE.md rules apply), with no tools: Claude only
// reads what the request holds and answers; the editor applies the answer.
//
// The command is found in this order: the plugin's `claude.command` option,
// the CARTO_DEV_EDITOR_CLAUDE environment variable, the native installer's
// ~/.local/bin/claude, then `claude` on the PATH.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const INSTALL_HINT = "Claude Code isn't installed (or not found). Install it in PowerShell with: irm https://claude.ai/install.ps1 | iex — then run `claude` once to sign in.";

export function findClaude(command) {
  if (command) return command;
  if (process.env.CARTO_DEV_EDITOR_CLAUDE) return process.env.CARTO_DEV_EDITOR_CLAUDE;
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const local = path.join(os.homedir(), ".local", "bin", exe);
  return fs.existsSync(local) ? local : "claude";
}

/** The arguments for one request (exported for the tests) */
export function claudeArgs({ system, schema, model, effort }) {
  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(schema),
    "--append-system-prompt", system,
    "--tools", "",                 // no tools: answer from the request alone
    "--strict-mcp-config",         // and no MCP servers to start
    "--permission-mode", "dontAsk",
    "--no-session-persistence",
  ];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  return args;
}

/** The answer in Claude Code's JSON output: the structured output, else JSON in the result text */
export function parseOutput(stdout) {
  let out;
  try {
    out = JSON.parse(stdout.trim().split("\n").filter(Boolean).at(-1));
  } catch {
    throw new Error(`Claude Code didn't answer as expected: ${stdout.trim().slice(0, 300) || "no output"}`);
  }
  if (out.is_error || (out.subtype && out.subtype !== "success")) {
    throw new Error(`Claude: ${String(out.result || out.subtype || "the request failed").slice(0, 400)}`);
  }
  if (out.structured_output) return { data: out.structured_output, cost: out.total_cost_usd, ms: out.duration_ms };
  const text = String(out.result ?? "").replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return { data: JSON.parse(text), cost: out.total_cost_usd, ms: out.duration_ms };
  } catch {
    throw new Error(`Claude answered without the expected data: ${text.slice(0, 300)}`);
  }
}

/** The child's environment (exported for the tests). Started from inside a
 * Claude Code session (e.g. its preview), the child would think it's nested;
 * and an ANTHROPIC_API_KEY in the environment would take precedence over the
 * user's sign-in, which is what the editor runs on. */
export function childEnv(parent = process.env) {
  const env = { ...parent };
  for (const k of Object.keys(env)) {
    if (k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_SSE") || k === "CLAUDE_CODE_ENTRYPOINT" || k === "ANTHROPIC_API_KEY") delete env[k];
  }
  return env;
}

export function createClaude({ root, command, model, effort, timeout = 240_000 } = {}) {
  // Looked up per request: installing Claude Code doesn't need a dev server restart

  /** { system, prompt, schema, signal } -> { data, cost, ms } */
  function run({ system, prompt, schema, signal }) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(findClaude(command), claudeArgs({ system, schema, model, effort }), { cwd: root, env: childEnv(), windowsHide: true });
      } catch (err) {
        return reject(new Error(err.code === "ENOENT" ? INSTALL_HINT : err.message));
      }
      let stdout = "", stderr = "", done = false;
      const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); fn(v); };
      const abort = () => { child.kill(); finish(reject, new Error("Cancelled.")); };
      const timer = setTimeout(() => { child.kill(); finish(reject, new Error(`Claude took longer than ${Math.round(timeout / 1000)} s, so the request was stopped.`)); }, timeout);
      signal?.addEventListener("abort", abort);
      child.stdout.on("data", (c) => { stdout += c; });
      child.stderr.on("data", (c) => { stderr += c; });
      child.on("error", (err) => finish(reject, new Error(err.code === "ENOENT" ? INSTALL_HINT : err.message)));
      child.on("close", (code) => {
        if (done) return;
        try {
          finish(resolve, parseOutput(stdout));
        } catch (err) {
          finish(reject, code && !stdout.trim() ? new Error(`Claude Code stopped (exit ${code}): ${stderr.trim().slice(0, 400)}`) : err);
        }
      });
      child.stdin.end(prompt);
    });
  }

  return { run, get bin() { return findClaude(command); } };
}
