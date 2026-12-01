// kata-native-pi {"format":"kata-pi","version":1,"scope":"user","workspace":"","executable":"/opt/homebrew/bin/kata","source":"/Users/alexanderjeurissen/.pi/agent/kata/contract.md","sourceSet":true,"contract":true,"attention":true}
const options = {"format":"kata-pi","version":1,"scope":"user","workspace":"","executable":"/opt/homebrew/bin/kata","source":"/Users/alexanderjeurissen/.pi/agent/kata/contract.md","sourceSet":true,"contract":true,"attention":true};

function kataAttentionHostSkip(identity) {
  try {
    const marker = JSON.parse(process.env.KATA_ATTENTION_HOST || "null");
    if (!marker || !Number.isInteger(marker.pid) || marker.pid <= 0 ||
        marker.pid === process.pid || typeof marker.identity !== "string" ||
        !marker.identity || marker.identity !== identity) return false;
    try { process.kill(marker.pid, 0); return true; }
    catch (error) { return error.code === "EPERM"; }
  } catch { return false; }
}
function kataAttentionHostClaim(identity) {
  process.env.KATA_ATTENTION_HOST = JSON.stringify({pid: process.pid, identity});
}
function kataAttentionHostRelease(identity) {
  if (process.env.KATA_ATTENTION_HOST === JSON.stringify({pid: process.pid, identity})) {
    delete process.env.KATA_ATTENTION_HOST;
  }
}
import path from "node:path";

// Shared within the native host, including resource reloads. Replacing a
// registration keeps the session baseline so a reload cannot erase a handoff.
const registryKey = Symbol.for("kata.pi.native.v1");
const registry = globalThis[registryKey] ||= { adapters: new Map(), active: new Map() };
const promptState = new WeakMap();

export default function kataHooks(pi) {
  // OMP also loads extensions from a shared PI_CODING_AGENT_DIR and exposes
  // zod on its host API; its own Kata adapter owns that host.
  if (pi.zod) return;
  const key = options.scope + ":" + options.workspace;
  const adapter = { options, pi };
  registry.adapters.set(key, adapter);
  function selected(ctx, capability) {
    const cwd = path.resolve(ctx.cwd);
    let winner;
    for (const candidate of registry.adapters.values()) {
      if (!candidate.options[capability]) continue;
      if (candidate.options.scope === "project") {
        const root = candidate.options.workspace;
        const relative = path.relative(root, cwd);
        if (relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))) {
          if (!winner || winner.options.scope !== "project" || root.length > winner.options.workspace.length) winner = candidate;
        }
      } else if (!winner) winner = candidate;
    }
    return winner === adapter;
  }
  async function attention(mode, baseline) {
    try {
      const result = await pi.exec(baseline.executable, ["agent-hook", "attention-native", "pi", mode,
        "--session", baseline.id, "--host-pid", String(process.pid), "--ref", baseline.ref,
        "--workspace", baseline.cwd], { cwd: baseline.cwd, timeout: 10000 });
      return result.code === 0 && !result.killed;
    } catch { return false; /* Attention is best effort and never emits model context. */ }
  }
  async function daemonAddress(baseline) {
    try {
      const result = await pi.exec(baseline.executable, ["--json", "--workspace", baseline.cwd, "daemon", "locate"],
        { cwd: baseline.cwd, timeout: 10000 });
      if (result.code !== 0 || result.killed) return "";
      const route = JSON.parse(result.stdout);
      const address = route.request_base_url || route.address;
      return typeof address === "string" ? address : "";
    } catch { return ""; /* An unknown daemon never matches another session. */ }
  }
  // The workspace still chooses the project for a bare ref.
  const attentionIdentity = (baseline, daemon) => JSON.stringify({ ref: baseline.ref, daemon, cwd: baseline.cwd });
  async function transition(mode, baseline) {
    const pending = { mode };
    baseline.pending = pending;
    pending.promise = (async () => {
      if (mode === "start") {
        // A nested session tracking its live parent's issue leaves attention
        // to the parent. Only an inherited marker can make it skip.
        const daemon = process.env.KATA_ATTENTION_HOST ? await daemonAddress(baseline) : "";
        if (registry.active.get(baseline.cwd) !== baseline ||
            (daemon && kataAttentionHostSkip(attentionIdentity(baseline, daemon)))) {
          if (baseline.pending === pending) delete baseline.pending;
          return;
        }
        baseline.startAttempted = true;
      }
      const succeeded = await attention(mode, baseline);
      if (registry.active.get(baseline.cwd) === baseline && succeeded) {
        if (mode === "start") {
          baseline.started = true;
          // The start can start a stopped daemon or replace an older one.
          const daemon = await daemonAddress(baseline);
          if (daemon && registry.active.get(baseline.cwd) === baseline && !baseline.ended) {
            baseline.identity = attentionIdentity(baseline, daemon);
            kataAttentionHostClaim(baseline.identity);
          }
        } else {
          baseline.ended = true;
          if (baseline.identity) kataAttentionHostRelease(baseline.identity);
        }
      }
      if (baseline.pending === pending) delete baseline.pending;
    })();
    await pending.promise;
  }
  if (options.attention) {
    pi.on("session_start", async (event, ctx) => {
      if (!selected(ctx, "attention") || !["startup", "new", "resume", "fork"].includes(event.reason)) return;
      const id = ctx.sessionManager.getSessionId();
      if (typeof id !== "string" || !id) return;
      const cwd = path.resolve(ctx.cwd);
      const previous = registry.active.get(cwd);
      const baseline = previous?.id === id && !previous.ended ? previous :
        { id, cwd, executable: options.executable, ref: (process.env.KATA_REF || "").trim(), started: false, startAttempted: false, ended: false };
      if (baseline.started || baseline.pending) return;
      registry.active.set(cwd, baseline);
      // Mirrors attentionRef: the CLI ignores these refs, so skip the daemon lookup.
      if (!baseline.ref || baseline.ref.startsWith("-")) return;
      await transition("start", baseline);
    });
    pi.on("session_shutdown", async (event, ctx) => {
      if (!selected(ctx, "attention") || event.reason !== "quit") return;
      const baseline = registry.active.get(path.resolve(ctx.cwd));
      if (!baseline || baseline.ended || baseline.id !== ctx.sessionManager.getSessionId()) return;
      if (baseline.pending) {
        const pending = baseline.pending;
        await pending.promise;
        if (pending.mode === "end") return;
      }
      // Baselines retained from an earlier adapter lack startAttempted, and
      // each of them attempted a start, even if its response was lost.
      if (baseline.startAttempted === false || !selected(ctx, "attention") || registry.active.get(baseline.cwd) !== baseline || baseline.ended || baseline.pending) return;
      await transition("end", baseline);
    });
  }
  if (options.contract) pi.on("before_agent_start", async (event, ctx) => {
    if (!selected(ctx, "contract")) return;
    const target = event.systemPromptOptions;
    if (!target || !target.sections) {
      ctx.ui?.notify("Kata context unavailable: Pi 0.99.1 structured prompt API is required.", "warning");
      return;
    }
    async function read(args, kind, parse, cwd = ctx.cwd) {
      try {
        const result = await pi.exec(options.executable, args, { cwd, timeout: 10000 });
        if (result.code !== 0 || result.killed) throw new Error("command failed");
        return parse(result.stdout);
      } catch {
        ctx.ui?.notify("Kata " + kind + " context unavailable; refresh on the next prompt.", "warning");
        return "Kata " + kind + " context is unavailable for this prompt.";
      }
    }
    // A relative source resolves against the install workspace, but the
    // contract gate checks the session directory named by --workspace.
    const args = ["agent-contract-hook"];
    if (options.sourceSet) args.push("--source", options.source);
    args.push("--workspace", path.resolve(ctx.cwd));
    const sourceCwd = options.scope === "project" && options.sourceSet && !path.isAbsolute(options.source)
      ? options.workspace : ctx.cwd;
    const contract = await read(args, "contract", stdout => {
      const text = JSON.parse(stdout)?.hookSpecificOutput?.additionalContext;
      if (typeof text !== "string") throw new Error("invalid contract response");
      return text;
    }, sourceCwd);
    const recipient = process.env.KATA_INBOX_USER;
    const inbox = recipient ? await read(["inbox", "--context", "--for", recipient], "inbox", stdout => stdout) : "";
    target.sections.kata_contract = contract;
    target.sections.kata_inbox = inbox;
    // Pi's forced prompt is opaque. Append to an earlier authored override,
    // while leaving a later authored override's native precedence intact.
    if (target.forceSystemPrompt !== undefined) {
      const previous = promptState.get(target);
      const base = previous && previous.result === target.forceSystemPrompt ? previous.base : target.forceSystemPrompt;
      const managed = [["kata_contract", contract], ["kata_inbox", inbox]].filter(([, text]) => text)
        .map(([name, text]) => "<" + name + ">\n" + text + "\n</" + name + ">").join("\n\n");
      target.forceSystemPrompt = base + (managed ? "\n\n" + managed : "");
      promptState.set(target, { base, result: target.forceSystemPrompt });
    }
  });
  // Pi destroys the runtime on session replacement as well as resource reload.
  // Retire every registration after terminal handling, retaining host baselines
  // so reload preserves handoffs and detached callbacks cannot erase new owners.
  pi.on("session_shutdown", (event, ctx) => {
    if (event.reason === "quit") {
      const baseline = registry.active.get(path.resolve(ctx.cwd));
      if (baseline && !baseline.ended && baseline.id === ctx.sessionManager.getSessionId()) return;
    }
    if (["new", "resume", "fork", "reload", "quit"].includes(event.reason) && registry.adapters.get(key) === adapter) registry.adapters.delete(key);
  });
}
// kata-generated-sha256: a1b9e85d645139f669df29c651361a7dfd166ef04bc859d0f5976f2ccd445db5
