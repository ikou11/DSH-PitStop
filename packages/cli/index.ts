#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { State, policy } from "../runner/state.js";
import { Planner, type Action } from "../runner/plan.js";
import { recommend, validName } from "../core/diagnostics.js";
import { simulate, bisect, transact, recover } from "../runner/verify.js";
import { save } from "../runner/state.js";
const desktop =
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
export function discoverHost() {
  const binary = process.env.DSH_BIN || (existsSync(desktop) ? desktop : "dsh");
  const version = execFileSync(binary, ["--version"], {
    timeout: 8000,
    encoding: "utf8",
  }).trim();
  return { binary, version, supported: version === "0.3.0-rc.2" };
}
async function main() {
  const {
    positionals: [command],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      profile: { type: "string" },
      json: { type: "boolean" },
      plan: { type: "string" },
      confirm: { type: "string" },
      snapshot: { type: "string" },
      name: { type: "string" },
      action: { type: "string" },
      package: { type: "string", multiple: true },
      registry: { type: "string" },
      trusted: { type: "boolean" },
      critical: { type: "string", multiple: true },
      check: { type: "string" },
      keep: { type: "string", multiple: true },
      "target-host": { type: "string" },
      stopped: { type: "boolean" },
    },
  });
  const host = discoverHost();
  if (command === "host") return host;
  if (v.profile !== "web" || !process.env.DSH_HOME)
    throw Error("Specify DSH_HOME and --profile web");
  const state = new State(realpathSync(process.env.DSH_HOME), host.version);
  const planner = new Planner(state, host.binary);
  if (command === "scan" || command === "doctor") {
    const report = state.scan();
    if (command === "doctor")
      process.exitCode = report.findings.some((f) => f.status === "fail")
        ? 1
        : report.findings.length
          ? 2
          : 0;
    return report;
  }
  if (command === "history") return state.history();
  if (command === "versions" && v.name && validName(v.name)) {
    const registry = new URL(v.registry || "https://registry.npmjs.org");
    if (registry.protocol !== "https:" && registry.hostname !== "127.0.0.1")
      throw Error("HTTPS required");
    const response = await fetch(
      new URL(encodeURIComponent(v.name), registry),
      { signal: AbortSignal.timeout(8000), redirect: "error" },
    );
    if (!response.ok) throw Error("Registry unavailable");
    const data = await response.json();
    return recommend(
      Object.values(data.versions),
      host.version,
      policy(state.dir).locked.includes(v.name),
    );
  }
  if (!host.supported) throw Error("Unsupported host version");
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  const opts = { signal: controller.signal };
  if (["simulate", "bisect", "recover"].includes(command) && !v.trusted)
    throw Error(
      "Review all bundles and pass --trusted to execute them in a copy",
    );
  if (command === "simulate" && v.plan) {
    const report = await simulate(
      planner,
      v.plan,
      v.critical || [],
      opts,
      v["target-host"],
    );
    if (report.diff.decision !== "pass")
      process.exitCode = report.diff.decision === "regression" ? 1 : 2;
    return report;
  }
  if (command === "bisect") return bisect(planner, opts, v.check, v.keep);
  if (command === "recover" && v.stopped && v.confirm === "restore")
    return recover(planner, opts);
  if (command === "snapshot") return state.locked(() => state.snapshot());
  if (command === "restore" && v.snapshot)
    return planner.prepare([
      { kind: "restore", spec: v.snapshot, name: v.name },
    ]);
  if (command === "plan") {
    const actions: Action[] = (v.package || []).map((item) => {
      const split = item.indexOf("@", 1);
      if (split < 1) throw Error("Expected name@target");
      return {
        kind: "update",
        name: item.slice(0, split),
        spec: item.slice(split + 1),
      };
    });
    if (
      v.action &&
      ["enable", "disable", "repair", "lock", "unlock"].includes(v.action)
    )
      actions.push({ kind: v.action as Action["kind"], name: v.name });
    return planner.prepare(actions);
  }
  if (command === "cancel" && v.plan)
    return state.locked(() => {
      const plan = planner.plan(v.plan!);
      if (plan.status !== "pending") throw Error("Already closed");
      plan.status = "cancelled";
      save(join(state.path(v.plan!), "plan.json"), plan);
      process.exitCode = 4;
      return plan;
    });
  if (command === "apply" && v.plan) {
    if (v.confirm !== v.plan || !v.stopped)
      throw Error("Stop Web, then pass --stopped --confirm <plan-id>");
    const plan = planner.plan(v.plan);
    if (plan.actions.every((a) => a.kind === "lock" || a.kind === "unlock"))
      return planner.apply(v.plan);
    if (!v.trusted) throw Error("Runtime verification requires --trusted");
    const result = await transact(planner, v.plan, opts);
    if ("recovery" in result) process.exitCode = 1;
    return result;
  }
  throw Error(
    "Expected host, scan, doctor, versions, history, snapshot, plan, apply, cancel or restore",
  );
}
main()
  .then((result) =>
    console.log(
      JSON.stringify(result, null, process.argv.includes("--json") ? 0 : 2),
    ),
  )
  .catch((error) => {
    const message = error.stderr ? "Package operation failed" : error.message;
    console.error(JSON.stringify({ error: message }));
    process.exitCode =
      error.name === "AbortError" ? 4 : message === "Recovery pending" ? 5 : 3;
  });
