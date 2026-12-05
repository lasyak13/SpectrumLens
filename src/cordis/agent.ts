// Runs `cordis-agent` directly from Node, so prompts containing JSON reach Cordis intact.
//
// Why: Windows PowerShell 5.1 strips the double quotes inside arguments it passes to
// native programs, and `cordis-agent` is a .cmd batch shim on Windows, which cmd.exe
// would also mangle. Instead we read the shim, find the real program it launches
// (usually node plus a script), and start that program ourselves with execFileSync.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, win32 } from "node:path";
import { fail } from "../errors.ts";
import { decodeText } from "../io/text.ts";

export interface AgentCommand {
  program: string;
  args: string[];
  via: string;
}

function tokenize(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2]);
  return out;
}

/** Work out the real command behind a Windows .cmd shim. Pure function: easy to test. */
export function parseCmdShim(
  text: string,
  shimDir: string,
  env: Record<string, string | undefined>,
  exists: (p: string) => boolean,
  nodePath: string,
  read: (p: string) => string | null = () => null
): AgentCommand {
  const dir = shimDir.endsWith("\\") || shimDir.endsWith("/") ? shimDir : shimDir + "\\";
  const vars: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const m = raw.match(/^\s*@?\s*set\s+"?([A-Za-z_][\w]*)=([^"]*)"?\s*$/i);
    if (m) vars[m[1].toLowerCase()] = m[2];
  }
  const expand = (s: string): string =>
    s
      .replace(/%~dp0/gi, dir)
      .replace(/%([A-Za-z_][\w]*)%/g, (all, name: string) => {
        const k = name.toLowerCase();
        if (k === "dp0") return dir;
        if (k === "_prog") return "%_prog%"; // resolved below
        if (vars[k] !== undefined) return expand(vars[k]);
        const e = Object.entries(env).find(([n]) => n.toLowerCase() === k);
        return e?.[1] ?? all;
      });

  const runLine = lines.find((l) => l.includes("%*"));
  if (!runLine) fail("CORDIS_SHIM", "could not find the line that launches the program in the cordis-agent shim");
  let cmd = runLine.slice(0, runLine.indexOf("%*"));
  // Pattern used by the Cordis installer:
  //   for /f "usebackq delims=" %%D in (`type "%LOCALAPPDATA%\...\current.txt"`) do "%%D\node\node.exe" "%%D\...\launcher.mjs" cordis-agent.mjs %*
  const loop = cmd.match(/for\s+\/f\s+(?:"[^"]*"\s+)?%%(\w)\s+in\s+\(\s*`\s*type\s+"?([^"`]+?)"?\s*`\s*\)\s+do\s+(.*)$/i);
  if (loop) {
    const file = expand(loop[2]);
    const content = read(file);
    if (content === null) fail("CORDIS_SHIM", `the cordis-agent shim reads ${file}, which could not be read`);
    const value = content.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0);
    if (!value) fail("CORDIS_SHIM", `${file} is empty`);
    cmd = loop[3].split(`%%${loop[1]}`).join(value);
  }
  if (cmd.includes("&")) cmd = cmd.slice(cmd.lastIndexOf("&") + 1);
  const tokens = tokenize(expand(cmd.trim().replace(/^@/, ""))).filter((t) => t.length > 0);
  if (tokens.length && /^call$/i.test(tokens[0])) tokens.shift();
  if (tokens.length === 0) fail("CORDIS_SHIM", "the cordis-agent shim launch line is empty");

  let program = tokens[0];
  const args = tokens.slice(1).map((a) => a.replace(/\\\\+/g, "\\"));
  const isNode = /(^|[\\/])node(\.exe)?$/i.test(program) || program === "%_prog%";
  if (isNode) {
    const local = win32.join(shimDir, "node.exe");
    program = program === "%_prog%" || !win32.isAbsolute(program) ? (exists(local) ? local : nodePath) : program;
  }
  program = program.replace(/\\\\+/g, "\\");
  if (/\.(cmd|bat)$/i.test(program)) fail("CORDIS_SHIM", `the cordis-agent shim calls another batch file (${program}); run that program directly or set CORDIS_AGENT_PROGRAM`);
  return { program, args, via: "shim" };
}

function findOnPath(names: string[]): string | null {
  const dirs = (process.env.PATH ?? process.env.Path ?? "").split(delimiter).filter(Boolean);
  for (const d of dirs) for (const n of names) {
    const p = join(d, n);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Decide how to start cordis-agent on this machine. */
export function resolveAgent(): AgentCommand {
  const override = process.env.CORDIS_AGENT_PROGRAM;
  if (override) {
    if (!existsSync(override)) fail("CORDIS_AGENT", `CORDIS_AGENT_PROGRAM points to a missing file: ${override}`);
    return /\.(m?js|cjs)$/i.test(override)
      ? { program: process.execPath, args: [override], via: "CORDIS_AGENT_PROGRAM" }
      : { program: override, args: [], via: "CORDIS_AGENT_PROGRAM" };
  }
  if (process.platform !== "win32") return { program: "cordis-agent", args: [], via: "PATH" };
  const exe = findOnPath(["cordis-agent.exe"]);
  if (exe) return { program: exe, args: [], via: "PATH" };
  const shim = findOnPath(["cordis-agent.cmd", "cordis-agent.bat"]);
  if (!shim) fail("CORDIS_AGENT", "cordis-agent was not found on PATH. Open a new PowerShell window and check that `cordis --help` works.");
  const readOrNull = (p: string): string | null => {
    try {
      return decodeText(readFileSync(p));
    } catch {
      return null;
    }
  };
  const cmd = parseCmdShim(decodeText(readFileSync(shim)), dirname(shim), process.env, existsSync, process.execPath, readOrNull);
  if (!existsSync(cmd.program) && /[\\/]/.test(cmd.program))
    fail("CORDIS_SHIM", `the cordis-agent shim points to ${cmd.program}, which does not exist`);
  for (const a of cmd.args) {
    // Only check absolute script paths; bare names (e.g. cordis-agent.mjs) are for the launcher itself.
    if (/\.(m?js|cjs)$/i.test(a) && isAbsolute(a) && !existsSync(a))
      fail("CORDIS_SHIM", `the cordis-agent shim points to ${a}, which does not exist`);
  }
  return { ...cmd, via: `shim ${shim}` };
}

export function runAgent(prompt: string, timeoutMs = 10 * 60 * 1000): string {
  const a = resolveAgent();
  try {
    return execFileSync(a.program, [...a.args, prompt], {
      encoding: "utf8",
      env: process.env,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
      windowsHide: true,
    });
  } catch (e) {
    const err = e as { stdout?: string; message: string };
    if (err.stdout) return err.stdout;
    fail("CORDIS_AGENT", `cordis-agent failed: ${err.message.split("\n")[0]}`);
  }
}
