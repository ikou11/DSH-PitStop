import { join } from "node:path";
import { existsSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { compare, isolate, type Probe } from "../core/compare.js";
import { manifest, read, shipped, inspect, hash } from "../adapters/profile.js";
import { State, fingerprint, save, uuid } from "./state.js";
import { Planner } from "./plan.js";
import { probe, type Options } from "./probe.js";

export async function bisect(
  planner: Planner,
  opts: Options = {},
  check = "boot",
  keep: string[] = [],
) {
  const { state: s, binary } = planner;
  const all = manifest(s.dir).dsh.profile.bundles;
  const base = all.filter((n) => shipped.includes(n));
  // Keep the target provider in the control group when testing a missing tool.
  for (const name of keep) {
    if (!all.includes(name)) throw Error("Unknown control bundle");
    base.push(name);
  }
  const names = all.filter((n) => !base.includes(n));
  const edges = s.scan().edges.filter((e) => e.kind !== "candidate");
  const closure = (ids: string[]) => {
    const set = new Set(ids);
    let prev = -1;
    while (prev !== set.size) {
      prev = set.size;
      for (const edge of edges) if (set.has(edge.from)) set.add(edge.to);
    }
    return names.filter((n) => set.has(n));
  };
  const baseline = fingerprint(s.dir);
  let trial = 0;
  const result = await isolate(
    names,
    async (ids) => {
      trial++;
      opts.progress?.("trial " + trial);
      if (fingerprint(s.dir) !== baseline) throw Error("Baseline changed");
      const selected = all.filter((n) => base.includes(n) || ids.includes(n));
      const r = await probe(binary, s.dir, {
        ...opts,
        selected,
        env: opts.trialEnv?.(trial),
      });
      if (
        check !== "boot" &&
        r.status === "pass" &&
        !Object.hasOwn(r.tools, check)
      )
        return { ...r, status: "fail", signature: "missing:" + check };
      return r;
    },
    closure,
  );
  const id = uuid();
  const record = {
    id,
    at: new Date().toISOString(),
    schemaVersion: 1,
    check,
    baseline,
    ...result,
  };
  s.init();
  mkdirSync(s.path(id), { mode: 0o700 });
  save(join(s.path(id), "report.json"), record);
  return record;
}
export async function simulate(
  planner: Planner,
  id: string,
  critical: string[],
  opts: Options = {},
  targetHost?: string,
) {
  const { state: s, binary } = planner;
  const plan = planner.plan(id);
  const files = join(s.path(id), "candidate");
  if (
    plan.status !== "pending" ||
    plan.baseline !== fingerprint(s.dir) ||
    plan.candidate !== fingerprint(files) ||
    plan.expires <= Date.now()
  )
    throw Error("Stale plan");
  const receipt = join(s.path(id), "verification.json");
  // A failed or cancelled retry must invalidate any earlier approval.
  rmSync(receipt, { force: true });
  opts.progress?.("baseline");
  const before = await probe(binary, s.dir, {
    ...opts,
    ping: critical.includes("fixture_ping"),
  });
  opts.progress?.("candidate");
  const after = await probe(targetHost || binary, files, {
    ...opts,
    ping: critical.includes("fixture_ping"),
  });
  const diff = compare(before, after, critical);
  const recoveryPlan = plan.actions.every((a) =>
    ["disable", "restore", "repair"].includes(a.kind),
  );
  if (
    recoveryPlan &&
    before.status === "fail" &&
    after.status === "pass" &&
    after.ping !== "fail" &&
    after.ping !== "unknown" &&
    !diff.missing.length &&
    !diff.tightened.length
  )
    diff.decision = "pass";
  const coverage = [];
  if (existsSync(join(s.home, "cordis.patch.yml")))
    coverage.push("home override excluded");
  if (targetHost) coverage.push("alternate host preview only");
  if (
    plan.baseline !== fingerprint(s.dir) ||
    plan.candidate !== fingerprint(files)
  )
    coverage.push("environment changed");
  if (coverage.length) diff.decision = "unknown";
  const graph = (dir: string) =>
    inspect(dir, s.host).edges.map((e) => [e.from, e.kind, e.to]);
  const services = { before: graph(s.dir), after: graph(files) };
  const config = (dir: string) =>
    ["cordis.patch.yml", "cordis.yml", "pnpm-workspace.yaml"].map((name) => ({
      name,
      digest: existsSync(join(dir, name))
        ? hash(readFileSync(join(dir, name)))
        : null,
    }));
  const configDiff = config(s.dir)
    .filter((v, i) => v.digest !== config(files)[i].digest)
    .map((v) => v.name);
  const report = {
    id,
    configDiff,
    services,
    at: new Date().toISOString(),
    schemaVersion: 1,
    baseline: plan.baseline,
    candidate: plan.candidate,
    critical,
    before,
    after,
    diff,
    coverage,
  };
  save(join(s.path(id), "report.json"), report);
  save(join(s.path(id), "verification.json"), {
    hash: hash(JSON.stringify(report)),
  });
  return report;
}
export type Simulation = Awaited<ReturnType<typeof simulate>>;
export const pending = (s: State) => join(s.root, "verify.json");
export async function transact(
  planner: Planner,
  id: string,
  opts: Options = {},
) {
  const { state: s, binary } = planner;
  const report = read<Simulation>(join(s.path(id), "report.json"));
  const plan = planner.plan(id);
  if (
    read<{ hash: string }>(join(s.path(id), "verification.json")).hash !==
      hash(JSON.stringify(report)) ||
    report.diff?.decision !== "pass" ||
    report.baseline !== plan.baseline ||
    report.candidate !== plan.candidate
  )
    throw Error("Passing simulation required");
  const result = planner.apply(id, true);
  const after = await probe(binary, s.dir, {
    ...opts,
    ping: report.critical.includes("fixture_ping"),
  });
  const diff = compare(report.after, after, report.critical);
  if (
    after.status !== "pass" ||
    diff.decision !== "pass" ||
    diff.removed.length
  ) {
    const recovery = await recover(planner, { signal: opts.signal });
    return { ...result, after, diff, recovery };
  }
  return s.locked(() => {
    if (fingerprint(s.dir) !== result.hash) throw Error("Recovery pending");
    const verified = s.snapshot("verified " + id);
    save(join(s.path(verified.id), "snapshot.json"), {
      ...verified,
      checks: "runtime-pass",
    });
    save(join(s.path(id), "result.json"), { ...result, after, diff });
    rmSync(pending(s));
    return { ...result, after, diff };
  });
}
export async function recover(planner: Planner, opts: Options = {}) {
  const { state: s, binary } = planner;
  const file = pending(s);
  s.reclaim();
  const run = read<{
    id: string;
    backup: string;
    target: string;
    expected: string;
  }>(file);
  s.locked(() => {
    const original = s.verified(run.backup);
    s.resumePartial(original);
    const current = fingerprint(s.dir);
    if (current === run.target) s.replace(original, current);
    else if (current !== run.expected)
      throw Error("Concurrent modification: manual recovery required");
  });
  const check = await probe(binary, s.dir, opts);
  if (check.status !== "pass" || fingerprint(s.dir) !== run.expected)
    throw Error("Recovery pending");
  const result = { ...run, check, restored: true };
  save(join(s.path(run.id), "result.json"), result);
  rmSync(file);
  return result;
}
