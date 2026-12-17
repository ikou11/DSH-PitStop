import assert from "node:assert/strict";
import {
  writeFileSync,
  readFileSync,
  renameSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { State, fingerprint } from "../dist/runtime/runner/state.js";
import { Planner } from "../dist/runtime/runner/plan.js";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { execFile, execFileSync } from "node:child_process";

export async function testM1({
  env,
  bin,
  plugin,
  pack,
  fixture,
  host,
  start,
  stop,
  invoke,
  panel,
  current,
}) {
  const state = new State(env.DSH_HOME, host.version),
    dir = state.dir;
  const planner = new Planner(state, bin);
  const name = "dsh-pitstop-fixture";
  const pkg = (n) => resolve("dist/fixtures/" + n + ".tgz");
  const commit = (...actions) => planner.apply(planner.prepare(actions).id);
  const enabled = () => state.scan().rows.find((r) => r.id === name).enabled;
  const version = () => state.scan().rows.find((r) => r.id === name).version;
  const ping = async () => {
    await start();
    assert.match(await invoke("fixture_ping"), /pong/);
    await stop();
  };
  plugin(
    "add",
    pack,
    fixture("1.0.0"),
    pkg("pitstop-helper"),
    pkg("pitstop-consumer"),
    pkg("pitstop-other"),
  );
  const baseline = state.snapshot();
  assert(!state.scan().findings.length);
  assert(state.scan().edges.some((e) => e.to === "pitstop-helper"));
  assert(state.scan().edges.some((e) => e.kind === "service"));
  const file = join(dir, "package.json");
  const before = readFileSync(file);
  const cfg = JSON.parse(before);
  cfg.dsh.profile.bundles = cfg.dsh.profile.bundles.filter((n) => n !== name);
  writeFileSync(file, JSON.stringify(cfg));
  assert(state.scan().findings.some((f) => f.ruleId === "selection"));
  writeFileSync(file, before);
  commit({ kind: "disable", name });
  assert(!enabled());
  assert(!state.scan().findings.some((f) => f.ruleId === "selection"));
  await start();
  assert(
    !JSON.parse(await invoke("dsh_pitstop_scan")).tools.includes(
      "fixture_ping",
    ),
  );
  await panel(true);
  const view = current().getByTestId("pitstop-overview");
  await view.getByText("依赖关系", { exact: true }).click();
  await view.getByText("pitstop-helper", { exact: true }).waitFor();
  await stop();
  console.log("T02 selection and intentional disable OK");
  const helper = join(dir, "node_modules/pitstop-helper");
  renameSync(helper, join(env.DSH_HOME, "disconnected-helper"));
  const broken = state.scan();
  assert(broken.findings.some((f) => f.ruleId === "dependency"));
  const repair = planner.prepare([{ kind: "repair" }]);
  const cli = resolve("dist/bin/dsh-pitstop");
  const runCli = (...args) =>
    promisify(execFile)(cli, [...args, "--profile", "web", "--json"], { env });
  const cancel = () =>
    execFileSync(cli, ["cancel", "--profile", "web", "--plan", repair.id], {
      env,
      stdio: "pipe",
    });
  assert.throws(cancel, (e) => e.status === 4);
  assert.throws(() => planner.apply(repair.id));
  assert(!existsSync(helper));
  const lock = join(dir, "pnpm-lock.yaml");
  const locked = readFileSync(lock);
  rmSync(lock);
  assert.throws(() => planner.prepare([{ kind: "repair" }]), /lockfile/);
  writeFileSync(lock, locked);
  commit({ kind: "repair" });
  assert.deepEqual(readFileSync(lock), locked);
  assert(!enabled());
  assert(existsSync(helper));
  commit({ kind: "enable", name });
  await ping();
  console.log(
    "T03 lockfile repair, cancellation, missing lock and service edges OK",
  );
  const update = { kind: "update", name, spec: fixture("1.1.0") };
  const beforeDownload = fingerprint(dir);
  assert.throws(() =>
    planner.prepare([{ ...update, spec: pkg("not-downloaded") }]),
  );
  assert.equal(beforeDownload, fingerprint(dir));
  const plan = planner.prepare([update]);
  const patch = join(dir, "cordis.patch.yml");
  const base = readFileSync(patch);
  writeFileSync(patch, base + "\n# stale\n");
  assert.throws(() => planner.apply(plan.id), /Stale/);
  writeFileSync(patch, base);
  state.locked(() => assert.throws(() => planner.apply(plan.id), /EEXIST/));
  commit({ kind: "lock", name });
  assert.throws(() => planner.prepare([update]), /locked/);
  const bulk = planner.prepare([
    update,
    { kind: "disable", name: "pitstop-other" },
  ]);
  assert.deepEqual(bulk.skipped, [name]);
  commit({ kind: "unlock", name });
  const race = planner.prepare([{ kind: "lock", name }]);
  const apply = () =>
    runCli("apply", "--plan", race.id, "--confirm", race.id, "--stopped");
  const results = await Promise.allSettled([apply(), apply()]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  commit({ kind: "unlock", name });
  const registry = createServer((req, res) => {
    const versions = {};
    for (const version of ["1.0.0", "1.1.0", "1.2.0", "1.3.0-beta.0"]) {
      versions[version] = {
        name,
        version,
        engines: { dsh: version === "1.2.0" ? ">=0.4" : "*" },
        peerDependencies: { "@deepseek-ai/dsh": "<0.1" },
      };
    }
    res.end(JSON.stringify({ versions }));
  });
  registry.listen(0, "127.0.0.1");
  await once(registry, "listening");
  try {
    const { stdout } = await runCli(
      "versions",
      "--name",
      name,
      "--registry",
      "http://127.0.0.1:" + registry.address().port,
    );
    assert.equal(JSON.parse(stdout).recommended, "1.1.0");
  } finally {
    registry.close();
  }
  assert.throws(
    () => planner.prepare([{ ...update, spec: fixture("1.0.1") }]),
    /Build authorization/,
  );
  console.log(
    "T04/T05 local registry, concurrent apply, locked selection and build refusal OK",
  );
  console.log("T05 stale plan, contention and version lock OK");
  const snap = state.snapshot();
  commit(update);
  assert.equal(version(), "1.1.0");
  await ping();
  commit({ ...update, spec: fixture("1.0.0") });
  assert.equal(version(), "1.0.0");
  commit(update);
  console.log("T04 exact upgrade/downgrade OK");
  commit({ kind: "disable", name: "pitstop-other" });
  commit({ kind: "restore", name, spec: snap.id });
  assert.equal(version(), "1.0.0");
  assert(!state.scan().rows.find((r) => r.id === "pitstop-other").enabled);
  await ping();
  commit({ kind: "restore", spec: snap.id });
  assert.equal(fingerprint(dir), snap.hash);
  await ping();
  writeFileSync(join(state.path(baseline.id), "files/package.json"), "{}");
  assert.throws(
    () => planner.prepare([{ kind: "restore", spec: baseline.id }]),
    /Invalid snapshot/,
  );
  assert(!state.scan().findings.length);
  console.log("T11 single/full restore and corruption rejection OK");
}
