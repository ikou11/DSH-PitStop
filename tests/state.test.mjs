import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { State, save, fingerprint } from "../dist/runtime/runner/state.js";
import { Planner } from "../dist/runtime/runner/plan.js";
function setup(t) {
  const home = mkdtempSync(join(tmpdir(), "pitstop-state-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const state = new State(home, "0.3.0-rc.2");
  const dir = join(state.dir, "node_modules/demo");
  mkdirSync(dir, { recursive: true });
  save(join(state.dir, "package.json"), {
    dependencies: { demo: "1.0.0" },
    dsh: { profile: { bundles: ["demo"] } },
  });
  save(join(dir, "package.json"), {
    name: "demo",
    version: "1.0.0",
    dsh: { bundle: { patch: "./cordis.patch.yml" } },
  });
  return { state, planner: new Planner(state, "unused") };
}
test("pending → applied is single-use, and snapshots validate bytes", (t) => {
  const { state, planner } = setup(t);
  const before = fingerprint(state.dir);
  const p = planner.prepare([{ kind: "disable", name: "demo" }]);
  assert.equal(p.status, "pending");
  assert.equal(before, fingerprint(state.dir));
  const { backup } = planner.apply(p.id);
  assert.equal(planner.plan(p.id).status, "applied");
  assert.throws(() => planner.apply(p.id));
  const src = state.verified(backup);
  assert.equal(fingerprint(src), before);
  writeFileSync(join(src, "package.json"), "{}");
  assert.throws(() => state.verified(backup));
});
test("an expired plan and a replaced candidate cannot write", (t) => {
  const { state, planner } = setup(t);
  const before = fingerprint(state.dir);
  const p = planner.prepare([{ kind: "lock", name: "demo" }]);
  const file = join(state.path(p.id), "plan.json");
  save(file, { ...p, expires: 0 });
  assert.throws(() => planner.apply(p.id));
  save(file, p);
  writeFileSync(join(state.path(p.id), "candidate/package.json"), "{}");
  assert.throws(() => planner.apply(p.id));
  assert.equal(fingerprint(state.dir), before);
});
