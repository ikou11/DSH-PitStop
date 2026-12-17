import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const name = "dsh-pitstop-fixture";
for (const version of ["1.0.0", "1.0.1", "1.1.0", "2.0.0", "2.0.1"]) {
  const dir = "dist/fixtures/" + version + "/package";
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    dir + "/package.json",
    JSON.stringify({
      name,
      version,
      engines: { dsh: "*" },
      ...(version === "1.0.1"
        ? { scripts: { postinstall: "echo needs-approval" } }
        : {}),
      type: "module",
      main: "index.js",
      dsh: { bundle: { patch: "./cordis.patch.yml" } },
    }),
  );
  writeFileSync(
    dir + "/cordis.patch.yml",
    "- insert:\n    - id: pitstop-fixture\n      name: " + name + "\n",
  );
  const tools = { fixture_echo: "echo" };
  if (version !== "2.0.0")
    tools.fixture_ping = version === "2.0.1" ? "wrong" : "pong";
  if (version === "1.1.0") tools.fixture_extra = "extra";
  writeFileSync(
    dir + "/index.js",
    `
    import {defineTool} from '@deepseek-ai/dsh-tools'
    export const inject=['tools']
    export function apply(ctx){
      for(const [name,value] of Object.entries(${JSON.stringify(tools)})){
        ctx.tools.register(defineTool({
          name, description:'PitStop test '+name,
          parameters:name==='fixture_echo'?{message:{type:'string',...${version === "2.0.0" ? "{required:true}" : "{}"}}}:{},
          output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
          async execute(args){return args.message ?? value}
        }))
      }
    }
  `,
  );
  execFileSync("tar", [
    "-czf",
    "dist/fixtures/" + name + "-" + version + ".tgz",
    "-C",
    dir + "/..",
    "package",
  ]);
}
import { resolve } from "node:path";
for (const id of ["pitstop-helper", "pitstop-consumer", "pitstop-other"]) {
  const dir = "dist/fixtures/" + id + "/package";
  mkdirSync(dir, { recursive: true });
  const consumer = id === "pitstop-consumer";
  const helper = id === "pitstop-helper";
  const details = helper
    ? {}
    : {
        dsh: { bundle: { patch: "./cordis.patch.yml" } },
        ...(consumer
          ? {
              dependencies: {
                "pitstop-helper":
                  "file:" + resolve("dist/fixtures/pitstop-helper.tgz"),
              },
              pitstop: { requires: ["sampleService"] },
            }
          : { pitstop: { provides: ["sampleService"] } }),
      };
  writeFileSync(
    dir + "/package.json",
    JSON.stringify({
      name: id,
      version: "1.0.0",
      main: "index.js",
      type: "module",
      ...details,
    }),
  );
  writeFileSync(
    dir + "/index.js",
    helper
      ? 'export default "ready"'
      : consumer
        ? 'import ready from "pitstop-helper"; export function apply(){ if(!ready) throw Error("missing") }'
        : 'export function apply(ctx){ctx.provide("sampleService",{})}',
  );
  if (!helper)
    writeFileSync(
      dir + "/cordis.patch.yml",
      "- insert:\n    - id: " + id + "\n      name: " + id + "\n",
    );
  execFileSync("tar", [
    "-czf",
    "dist/fixtures/" + id + ".tgz",
    "-C",
    dir + "/..",
    "package",
  ]);
}
for (const name of [
  ...Array.from(
    { length: 15 },
    (_, i) => "good-" + String(i + 1).padStart(2, "0"),
  ),
  "bad-boot",
  "pair-a",
  "pair-b",
  "flaky",
  "fail-after",
]) {
  const dir = "dist/fixtures/" + name + "/package";
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    dir + "/package.json",
    JSON.stringify({
      name,
      version: "1.0.0",
      type: "module",
      main: "index.js",
      dsh: { bundle: { patch: "./cordis.patch.yml" } },
    }),
  );
  writeFileSync(
    dir + "/cordis.patch.yml",
    "- insert:\n    - id: pitstop-" + name + "\n      name: " + name + "\n",
  );
  writeFileSync(
    dir + "/index.js",
    `
 export const inject=['profileContext']
 export function apply(ctx){
 const name=${JSON.stringify(name)}
 if(name==='bad-boot'||(name==='pair-a'&&ctx.profileContext.startedBundles.includes('pair-b'))||(name==='flaky'&&process.env.PITSTOP_FLAKY==='1')||(name==='fail-after'&&process.env.PITSTOP_AFTER==='1')) throw Error('DSH_PITSTOP_FIXTURE_BOOT')
 }`,
  );
  execFileSync("tar", [
    "-czf",
    "dist/fixtures/" + name + ".tgz",
    "-C",
    dir + "/..",
    "package",
  ]);
}
