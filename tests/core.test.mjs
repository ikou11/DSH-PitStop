import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compatibility,
  recommend,
  impact,
  validName,
} from "../dist/runtime/core/diagnostics.js";
const host = "0.3.0-rc.2";
test("engines priority, prereleases, invalid and absent requirements", () => {
  const peerDependencies = { "@deepseek-ai/dsh-tools": "<0.1" };
  assert.equal(
    compatibility({ engines: { dsh: ">=0.2 <0.4" }, peerDependencies }, host)
      .status,
    "pass",
  );
  assert.equal(compatibility({ peerDependencies }, host).status, "fail");
  assert.equal(compatibility({ engines: null }, host).status, "fail");
  assert.equal(
    compatibility({ engines: { dsh: "workspace:*" } }, host).status,
    "fail",
  );
  assert.equal(
    compatibility(
      { peerDependencies: { "@deepseek-ai/dsh": "workspace:*" } },
      host,
    ).status,
    "pass",
  );
  assert.equal(compatibility({}, host).status, "unknown");
});
test("version policy skips prerelease and incompatible versions", () => {
  const versions = ["1.0.0", "1.1.0", "1.2.0", "1.3.0-alpha.1"].map(
    (version) => ({
      version,
      engines: { dsh: version === "1.2.0" ? ">=0.4.0" : "*" },
    }),
  );
  assert.equal(recommend(versions, host).recommended, "1.1.0");
  assert.equal(recommend(versions, host, true).recommended, undefined);
});
test("reverse impact handles cycles, does not infer candidate edges", () => {
  assert.deepEqual(
    impact(
      [
        { from: "a", to: "b" },
        { from: "b", to: "a" },
        { from: "c", to: "a", kind: "candidate" },
      ],
      ["a"],
    ),
    ["a", "b"],
  );
  assert(!validName("../evil"));
});
