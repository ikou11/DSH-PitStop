import { chromium } from "playwright-core";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";

const bin =
  process.env.DSH_BIN ||
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const cwd = mkdtempSync(join(tmpdir(), "pitstop-"));
const home = join(cwd, "home");
const env = {
  PATH: process.env.PATH,
  HOME: cwd,
  DSH_HOME: home,
  DSH_TELEMETRY_DISABLED: "1",
  PITSTOP_TEST_KEY: "dummy-local",
};
const run = (...args) =>
  execFileSync(bin, args, { cwd, env, encoding: "utf8", timeout: 30000 });
const profile = join(home, "profiles/web");
const manifest = () =>
  JSON.parse(readFileSync(join(profile, "package.json"), "utf8"));
const tool = "dsh_pitstop_scan";
let captured,
  names,
  target = tool,
  args = {};
// Local OpenAI-compatible scripted model. Only request tools exposed by dsh.
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const { messages, tools = [] } = JSON.parse(Buffer.concat(chunks));
  const result = messages.findLast((m) => m.role === "tool");
  if (tools.length) names = tools.map((t) => t.function.name);
  const call = !result && tools.some((t) => t.function.name === target);
  if (result) captured = result.content;

  res.writeHead(200, { "Content-Type": "text/event-stream" });
  function send(delta, finish_reason = null) {
    res.write(
      "data: " +
        JSON.stringify({
          id: "chatcmpl-test",
          model: "pitstop-model",
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        "\n\n",
    );
  }
  send({ role: "assistant" });
  if (call)
    send({
      tool_calls: [
        {
          index: 0,
          id: "call_test",
          type: "function",
          function: { name: target, arguments: JSON.stringify(args) },
        },
      ],
    });
  else send({ content: "PITSTOP_TEST_DONE" });
  send({}, call ? "tool_calls" : "stop");
  res.end("data: [DONE]\n\n");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
let child, browser, page;
async function stop() {
  if (page) await page.context().close();
  page = undefined;
  if (child && child.exitCode === null && !child.signalCode) {
    const exit = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exit;
    clearTimeout(timer);
  }
}
async function start() {
  child = spawn(
    bin,
    ["web", "--host", "127.0.0.1", "--port", "0", "--no-open"],
    { cwd, env },
  );
  let output = "";
  const url = await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error("boot timeout")), 30000);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (data) => {
        output += data;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?[^\s]+\s/);
        if (match) {
          clearTimeout(timeout);
          ok(match[0].trim());
        }
      });
    child.once("exit", () => {
      clearTimeout(timeout);
      fail(Error(output.replace(/http\S+/g, "[url]").slice(-900)));
    });
  });
  page = await browser.newPage({ locale: "zh-CN" });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => console.log("UI", e.message.slice(0, 180)));
  await page.goto(url);
  await page
    .getByRole("button", { name: "插件", exact: true })
    .first()
    .waitFor();
  await page.waitForTimeout(1200);
  const next = page.getByText("继续", { exact: true }).first();
  if (await next.isVisible()) await next.click();
  await page.waitForTimeout(600);
}
try {
  console.log("DSH", run("--version").trim());
  run("web", "--dump-config");
  const before = manifest();
  writeFileSync(
    join(profile, "cordis.patch.yml"),
    `
- id: llm-pi-ai
  config:
    providers:
      pitstop-local:
        displayName: PitStop Local
        apiKeyEnv: PITSTOP_TEST_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${server.address().port}/v1
        models:
          - id: pitstop-model
            name: PitStop Model
            contextWindow: 131072
- id: agent-default-model
  config:
    provider: pitstop-local
    model: pitstop-model
`,
  );
  const plugin = (...args) => run("plugin", "--profile", "web", ...args);
  const pack = resolve("dist/dsh-pitstop.tgz");
  const fixture = (v) =>
    resolve("dist/fixtures/dsh-pitstop-fixture-" + v + ".tgz");
  const host = JSON.parse(
    execFileSync(resolve("dist/bin/dsh-pitstop"), ["host"], {
      env,
      encoding: "utf8",
    }),
  );
  assert.equal(host.version, run("--version").trim());
  assert(host.supported);
  browser = await chromium.launch({ channel: "chrome" });
  const patch = readFileSync(join(profile, "cordis.patch.yml"));
  async function invoke(name, input = {}) {
    args = input;
    captured = undefined;
    names = undefined;
    target = name;
    const editor = page.locator("[contenteditable=true]").first();
    await editor.fill("Call " + target);
    await editor.press("Enter");
    for (let i = 0; i < 80 && !captured; i++) await page.waitForTimeout(150);
    assert(captured, "no tool result: " + name);
    assert.equal(names.filter((n) => n === name).length, 1);
    return captured;
  }
  async function panel(present) {
    await page
      .getByRole("button", { name: "插件", exact: true })
      .first()
      .click();
    await page
      .getByText("dsh-pitstop-fixture", { exact: true })
      .first()
      .waitFor();
    const entry = page.getByText("dsh-pitstop", { exact: true });
    assert.equal(await entry.count(), present ? 1 : 0);
    if (present) {
      await entry.click();
      await page
        .getByTestId("pitstop-overview")
        .getByText(/dsh-pitstop-fixture/)
        .waitFor();
    }
  }
  if (process.argv.includes("--m3")) {
    const { testM3 } = await import("./m3.mjs");
    await testM3({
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
      current: () => page,
    });
  } else if (process.argv.includes("--m1")) {
    const { testM1 } = await import("./m1.mjs");
    await testM1({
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
      current: () => page,
    });
  } else {
    await start();
    await stop();
    const baseline = manifest();
    env.DSH_HOME = join(cwd, "second");
    run("web", "--dump-config");
    writeFileSync(join(env.DSH_HOME, "profiles/web/cordis.patch.yml"), patch);
    plugin("add", pack, fixture("1.0.0"));
    assert.deepEqual(manifest(), baseline);
    await start();
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await page.locator("[contenteditable=true]").first().waitFor();
    }
    mkdirSync("evidence/m0", { recursive: true });
    const scan = JSON.parse(await invoke(tool));
    assert.equal(scan.profile, "web");
    assert(
      scan.bundles.some((b) => b.name === "dsh-pitstop-fixture" && b.enabled),
    );
    assert(scan.tools.includes("fixture_ping"));
    await panel(true);
    await page
      .getByTestId("pitstop-overview")
      .screenshot({ path: "evidence/m0/panel.png" });
    console.log("T00/T01 profiles, refresh, panel, scan OK");
    await stop();
    plugin("remove", "dsh-pitstop");
    await start();
    assert.match(await invoke("fixture_ping"), /pong/);
    assert(!names.includes(tool));
    await panel(false);
    await stop();
    plugin("add", pack, fixture("2.0.0"));
    await start();
    const changed = JSON.parse(await invoke(tool));
    assert(!changed.tools.includes("fixture_ping"));
    assert(changed.tools.includes("fixture_echo"));
    await panel(true);
    writeFileSync(
      "evidence/m0/scan.json",
      JSON.stringify({ host: host.version, scan, changed }, null, 2),
    );
    console.log("T01 uninstall/reinstall, T08 missing ping OK");
    await stop();
    env.DSH_HOME = home;
    await start();
    assert.deepEqual(manifest(), baseline);
    assert.deepEqual(
      manifest().dsh.profile.bundles,
      before.dsh.profile.bundles,
    );
    console.log("T00 original web profile restart OK");
  }
} catch (e) {
  if (page) console.error((await page.locator("body").innerText()).slice(-350));
  throw e;
} finally {
  await stop();
  await browser?.close();
  server.close();
  rmSync(cwd, { recursive: true, force: true });
}
