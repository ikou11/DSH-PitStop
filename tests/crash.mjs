// Test-only child simulates an abrupt process exit between profile file renames.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { State } from "../dist/runtime/runner/state.js";
import { Planner } from "../dist/runtime/runner/plan.js";
const [home, version, id] = process.argv.slice(2);
const state = new State(home, version);
const rename = fs.renameSync;
fs.renameSync = (src, dst) => {
  rename(src, dst);
  if (dst === state.dir + "/package.json") process.exit(73);
};
syncBuiltinESMExports();
new Planner(state, "unused").apply(id, true);
