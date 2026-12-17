import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { probe } from "../dist/runtime/runner/probe.js";
import { State, fingerprint } from "../dist/runtime/runner/state.js";
import { Planner } from "../dist/runtime/runner/plan.js";
import {
  bisect,
  simulate,
  transact,
  recover,
} from "../dist/runtime/runner/verify.js";

const home = mkdtempSync(join(tmpdir(), "pitstop-m2-"));
const bin =
  process.env.DSH_BIN ||
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const env = {
  HOME: process.env.HOME,
  DSH_HOME: home,
  PATH: process.env.PATH,
  DSH_TELEMETRY_DISABLED: "1",
};
const run = (...args) =>
  execFileSync(bin, args, { cwd: home, env, encoding: "utf8", timeout: 30000 });
const add = (...packages) =>
  run("plugin", "--profile", "web", "add", ...packages);
const fixture = "dsh-pitstop-fixture";
const pack = (n) => resolve("dist/fixtures/" + n + ".tgz");
const state = new State(home, run("--version").trim());
const planner = new Planner(state, bin);
try {
  run("web", "--dump-config");
  add(resolve("dist/dsh-pitstop.tgz"), pack(fixture + "-1.0.0"));
  const before = await probe(bin, state.dir, { ping: true, timeout: 6000 });
  console.log(
    "baseline",
    before.signature,
    before.ping,
    Object.keys(before.tools).length,
    before.tools.fixture_echo,
  );
  assert.equal(before.ping, "pass");
  for (const version of ["1.1.0", "2.0.0", "2.0.1"]) {
    const plan = planner.prepare([
      { kind: "update", name: fixture, spec: pack(fixture + "-" + version) },
    ]);
    const { after, diff } = await simulate(planner, plan.id, ["fixture_ping"]);
    console.log(version, diff.decision, diff.tightened, after.ping);
    assert.equal(diff.decision, version === "1.1.0" ? "pass" : "regression");
    if (version === "2.0.0") assert(diff.tightened.includes("fixture_echo"));
    assert.equal(fingerprint(state.dir), plan.baseline);
  }
  assert.equal((await probe(bin, state.dir, { ping: true })).ping, "pass");
  const timeout = await probe(bin, state.dir, { timeout: 1 });
  assert.equal(timeout.signature, "timeout");
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 100);
  await assert.rejects(probe(bin, state.dir, { signal: abort.signal }), {
    name: "AbortError",
  });
  console.log("T09 timeout and cancellation OK");
  const basePatch = join(state.dir, "cordis.patch.yml");
  const original = readFileSync(basePatch);
  const snapshot = state.snapshot();
  writeFileSync(basePatch, original + "\n# changed config\n");
  add(pack("pitstop-other"), pack("pitstop-helper"), pack("pitstop-consumer"));
  const testConfig = planner.prepare([{ kind: "restore", spec: snapshot.id }]);
  const covered = await simulate(planner, testConfig.id, ["unknown_tool"]);
  assert(covered.configDiff.includes("cordis.patch.yml"));
  assert(covered.services.before.length > covered.services.after.length);
  assert.equal(covered.diff.decision, "unknown");
  await assert.rejects(transact(planner, testConfig.id));
  writeFileSync(
    basePatch,
    original + "\n- insert:\n    - id: required-bad\n      name: bad-boot\n",
  );
  add(pack("bad-boot"));
  const broken = await bisect(planner);
  assert.equal(broken.reason, "base-failure");
  writeFileSync(basePatch, original);
  planner.apply(planner.prepare([{ kind: "restore", spec: snapshot.id }]).id);
  console.log(
    "T07 base failure, T10 config/service differences and unknown tool OK",
  );
  const good = Array.from(
    { length: 15 },
    (_, i) => "good-" + String(i + 1).padStart(2, "0"),
  );
  add(...good.map(pack), pack("bad-boot"));
  const found = await bisect(planner, { timeout: 7000 });
  console.log(
    "T06",
    found.reason,
    found.candidate,
    found.attempts.length,
    found.attempts[0],
  );
  assert.equal(found.candidate, "bad-boot");
  const manifest = join(state.dir, "package.json");
  const profile = () => JSON.parse(readFileSync(manifest));
  const move = profile();
  move.dsh.profile.bundles = move.dsh.profile.bundles
    .filter((id) => id !== "bad-boot")
    .concat("bad-boot");
  writeFileSync(manifest, JSON.stringify(move));
  assert.equal((await bisect(planner)).candidate, "bad-boot");
  const disable = planner.prepare([{ kind: "disable", name: "bad-boot" }]);
  assert.equal((await simulate(planner, disable.id, [])).diff.decision, "pass");
  await transact(planner, disable.id);
  assert.equal((await probe(bin, state.dir)).status, "pass");
  assert.equal((await bisect(planner)).reason, "not-reproduced");

  add(...["pair-a", "pair-b", "flaky", "fail-after"].map(pack));
  const extra = profile();
  const select = (names) => {
    extra.dsh.profile.bundles = [
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-web-app",
      ...names,
    ];
    writeFileSync(manifest, JSON.stringify(extra));
  };
  select(["pair-a", "pair-b"]);
  assert.equal((await bisect(planner)).reason, "combination");
  select(["flaky"]);
  assert.equal(
    (
      await bisect(planner, {
        trialEnv: (n) => ({ PITSTOP_FLAKY: String(n % 2) }),
      })
    ).reason,
    "unstable",
  );
  select(["fail-after", fixture]);
  const base = fingerprint(state.dir);
  const update = () =>
    planner.prepare([
      { kind: "update", name: fixture, spec: pack(fixture + "-1.1.0") },
    ]);
  const plan = update();
  const pre = await simulate(planner, plan.id, ["fixture_ping"]);
  assert.equal(pre.diff.decision, "pass");
  const failed = await transact(planner, plan.id, {
    env: { PITSTOP_AFTER: "1" },
  });
  assert(failed.recovery?.restored);
  assert.equal(fingerprint(state.dir), base);
  const crash = update();
  assert.throws(
    () =>
      execFileSync(process.execPath, [
        "tests/crash.mjs",
        home,
        state.host,
        crash.id,
      ]),
    (e) => e.status === 73,
  );
  assert(existsSync(join(state.root, "pending.json")));
  assert((await recover(planner)).restored);
  assert.equal(fingerprint(state.dir), base);
  const interrupted = update();
  const pending = planner.apply(interrupted.id, true);
  const backup = state.verified(pending.backup);
  renameSync(backup, backup + "-gone");
  await assert.rejects(recover(planner));
  assert(existsSync(join(state.root, "verify.json")));
  renameSync(backup + "-gone", backup);
  assert((await recover(planner)).restored);
  assert.equal(fingerprint(state.dir), base);
  console.log(
    "T06 second position, T07 combination/unstable, T12 rollback and interrupted verification OK",
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
