import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { State, fingerprint } from "../dist/runtime/runner/state.js";

import { runs } from "../dist/runtime/runner/reports.js";

export async function testM3({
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
  const s = new State(env.DSH_HOME, host.version);
  const cli = (...args) =>
    execFileSync(
      resolve("dist/bin/dsh-pitstop"),
      [...args, "--profile", "web"],
      { env, encoding: "utf8", stdio: "pipe" },
    );
  const name = "dsh-pitstop-fixture";
  plugin("add", pack, fixture("1.0.0"));
  await start();
  const page = current();
  const draft = JSON.parse(
    await invoke("dsh_pitstop_plan", { name, action: "disable" }),
  );
  assert.equal(draft.name, name);
  assert(!runs(s).length);
  // Exercise PitStop's authorization boundary. The browser is logged in, but
  // an unconfirmed POST must not be accepted.
  const blocked = await page.evaluate(
    async () =>
      (
        await fetch("/pitstop/diagnostics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ op: "snapshot" }),
        })
      ).status,
  );
  assert.equal(blocked, 403);
  await panel(true);
  const view = page.getByTestId("pitstop-overview");
  const click = (label) =>
    view.getByRole("button", { name: label, exact: true }).click();
  const root = "evidence/m3";
  mkdirSync(root, { recursive: true });
  for (const lang of ["zh", "en"]) {
    if (lang === "en") await click("EN");
    for (const theme of ["light", "dark"]) {
      const currentTheme = await view.getAttribute("data-theme");
      if (theme !== currentTheme)
        await click(
          lang === "zh"
            ? theme === "dark"
              ? "深色"
              : "浅色"
            : theme === "dark"
              ? "Dark"
              : "Light",
        );
      await view.screenshot({ path: root + "/" + lang + "-" + theme + ".png" });
      assert(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    }
  }
  await click("中文");
  await view.getByPlaceholder("搜索插件").fill("no-such-package");
  await view.getByText("暂无记录").waitFor();
  await view.getByPlaceholder("搜索插件").fill("");
  await click("创建快照");
  await page.keyboard.press("Escape");
  assert(!s.history().length);
  await click("创建快照");
  await click("确认");
  await view.getByRole("button", { name: "准备恢复" }).waitFor();
  assert.equal(s.history().length, 1);
  await click("概览");
  await view
    .getByText(name, { exact: true })
    .locator("..")
    .getByText("管理")
    .click();
  await click("禁用");
  await click("确认");
  await view.getByRole("button", { name: "预演" }).waitFor();
  const id = runs(s)[0].id;
  const before = fingerprint(s.dir);
  assert.throws(
    () => cli("simulate", "--plan", id),
    (e) => e.status === 3,
  );
  assert(!runs(s)[0].decision);
  await click("预演");
  await click("确认");
  await click("取消任务");
  await view.getByText("已取消", { exact: true }).waitFor();
  assert.equal(before, fingerprint(s.dir));
  await click("预演");
  await click("确认");
  await view.getByText("执行中", { exact: true }).waitFor();
  await page.reload();
  await page.waitForTimeout(1700);
  if (!(await view.isVisible())) await panel(true);
  await click("升级与救援");
  await view.getByText(/待确认 · 通过/).waitFor({ timeout: 25000 });
  await click("详情");
  await view.getByText(/dsh-pitstop apply/).waitFor();
  assert.equal(fingerprint(s.dir), before);
  await view.screenshot({ path: root + "/preview.png" });
  console.log("T13 UI, keyboard cancel, read-only tool, reload and preview OK");
  await stop();
  await start();
  const report = JSON.parse(await invoke("dsh_pitstop_diff", { id }));
  assert.equal(report.report.diff.decision, "pass");
  await stop();
  const record = join(s.path(id), "report.json");
  const originalReport = readFileSync(record);
  writeFileSync(
    record,
    JSON.stringify({
      ...JSON.parse(readFileSync(record)),
      cookie: "PRIVATE_COOKIE",
      url: "https://example.org/?token=PRIVATE_TOKEN",
      logs: "PRIVATE_INSTRUCTION",
      apiKey: "PRIVATE_KEY",
      path: "/Users/PRIVATE_PATH/file",
    }),
  );
  await start();
  const redactedTool = await invoke("dsh_pitstop_diff", { id });
  assert(
    redactedTool.includes("fixture_ping") && !redactedTool.includes("PRIVATE_"),
  );
  const redactedPage = await current().evaluate(
    async (id) => (await fetch("/pitstop/diagnostics?run=" + id)).text(),
    id,
  );
  assert(
    redactedPage.includes("fixture_ping") && !redactedPage.includes("PRIVATE_"),
  );
  await stop();
  for (const format of ["json", "markdown"]) {
    const result = cli("report", "--run", id, "--format", format);
    assert(!result.includes("PRIVATE_"));
    assert(result.includes("fixture_ping"));
    writeFileSync(
      root + "/export." + (format === "json" ? "json" : "md"),
      result,
    );
  }
  assert.equal(JSON.parse(cli("scan")).profile, "web");
  assert.throws(
    () => cli("versions", "--name", name, "--registry", "http://127.0.0.1:1/"),
    (e) => e.status === 2 && JSON.parse(e.stdout).status === "unknown",
  );
  assert.throws(() =>
    cli("apply", "--plan", id, "--stopped", "--confirm", id, "--trusted"),
  );
  writeFileSync(record, originalReport);
  const applied = JSON.parse(
    cli("apply", "--plan", id, "--stopped", "--confirm", id, "--trusted"),
  );
  assert(applied.backup);
  assert(!s.scan().rows.find((r) => r.id === name).enabled);
  await start();
  const status = JSON.parse(await invoke("dsh_pitstop_run_status"));
  assert.equal(status.runs.find((r) => r.id === id).status, "applied");
  await stop();
  const standalone = join(s.dir, "node_modules/dsh-pitstop/cli.mjs");
  assert.equal(
    JSON.parse(
      execFileSync(process.execPath, [standalone, "scan", "--profile", "web"], {
        env,
        encoding: "utf8",
      }),
    ).profile,
    "web",
  );
  const manifestFile = join(s.dir, "package.json");
  const clean = readFileSync(manifestFile);
  const modified = JSON.parse(clean);
  const long = "pitstop-" + "long-".repeat(31) + "sample";
  modified.dependencies[long] = "1.0.0";
  modified.dependencies["pitstop-unavailable"] = "1.0.0";
  writeFileSync(manifestFile, JSON.stringify(modified));
  await start();
  const problems = JSON.parse(await invoke("dsh_pitstop_doctor"));
  assert(problems.findings.filter((f) => f.status === "fail").length >= 2);
  await panel(true);
  const issues = current().getByTestId("pitstop-overview");
  await issues.getByRole("button", { name: "异常", exact: true }).click();
  await issues.getByText(long, { exact: true }).waitFor();
  assert(await issues.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await stop();
  writeFileSync(manifestFile, clean);
  console.log(
    "T14 offline CLI, browser and Agent redaction, long names and JSON/Markdown exports OK",
  );
}
