import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const name = "dsh-pitstop-fixture";
for (const version of ["1.0.0", "1.1.0", "2.0.0", "2.0.1"]) {
  const dir = "dist/fixtures/" + version + "/package";
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    dir + "/package.json",
    JSON.stringify({
      name,
      version,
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
