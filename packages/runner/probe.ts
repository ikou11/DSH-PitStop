import { spawn } from "node:child_process";
import {
  mkdtempSync,
  lstatSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import { manifest, read, hash } from "../adapters/profile.js";
import { copyProfile, save } from "./state.js";
import type { Probe } from "../core/compare.js";

// Mounted only in an explicitly trusted copy. Only the sample's read-only ping
// can be executed; all other third-party capabilities are metadata only.
const collector = String.raw`
import {writeFileSync,renameSync} from 'node:fs'
export const inject=['tools','pluginManager']
export function apply(ctx){
  const timer=setTimeout(async()=>{
   const result=process.env.PITSTOP_RESULT
   try{
     const entries=Object.fromEntries((await ctx.pluginManager.listPlugins()).map(row=>[row.moduleName,row.fiberPhase]))
     const tools=Object.fromEntries(ctx.tools.getAll().map(({name,parameters:p})=>[name,{
       required:[...(p?.required||[])].sort(),
       types:Object.fromEntries(Object.keys(p?.properties||{}).sort().map(k=>[k,p.properties[k].type||'unknown']))
     }]))
     let ping
     if(process.env.PITSTOP_CHECK_PING==='1' && tools.fixture_ping){
       const {results}=await ctx.tools.execute({signal:AbortSignal.timeout(10000),calls:[{type:'tool-call',id:'pitstop',name:'fixture_ping',arguments:'{}'}]})
       ping=results[0].result.isError?'unknown':results[0].result.value==='pong'?'pass':'fail'
     }
     writeFileSync(result+'.tmp',JSON.stringify({tools,entries,ping}))
     renameSync(result+'.tmp',result)
   }catch{writeFileSync(result,JSON.stringify({error:true}))}
  },600)
  ctx.effect(()=>()=>clearTimeout(timer),'probe')
}
`;
export type Options = {
  selected?: string[];
  signal?: AbortSignal;
  timeout?: number;
  ping?: boolean;
  progress?: (step: string) => void;
  env?: Record<string, string>;
  trialEnv?: (n: number) => Record<string, string>;
};
export async function probe(
  bin: string,
  source: string,
  opts: Options = {},
): Promise<Probe> {
  const root = mkdtempSync(join(tmpdir(), "pitstop-check-"));
  const dir = join(root, "profiles/web"),
    file = join(root, "observed.json");
  const since = Date.now();
  const empty = (
    signature: string,
    status: Probe["status"] = "unknown",
  ): Probe => ({
    signature,
    status,
    entries: {},
    tools: {},
    elapsed: Date.now() - since,
  });
  let child: ReturnType<typeof spawn> | undefined;
  try {
    opts.signal?.throwIfAborted();
    copyProfile(source, dir);
    const m = manifest(dir);
    if (m.dsh.profile.bundles.includes("pitstop-runtime-probe"))
      throw Error("Reserved probe id");
    const id = "pitstop-runtime-probe";
    const moduleDir = join(dir, "node_modules", id);
    if (lstatSync(moduleDir, { throwIfNoEntry: false }))
      throw Error("Reserved probe id already exists");
    mkdirSync(moduleDir, { recursive: true });
    save(join(moduleDir, "package.json"), {
      name: id,
      type: "module",
      version: "1.0.0",
      main: "index.js",
      dsh: { bundle: { patch: "./cordis.patch.yml" } },
    });
    writeFileSync(join(moduleDir, "index.js"), collector);
    writeFileSync(
      join(moduleDir, "cordis.patch.yml"),
      "- insert:\n    - id: pitstop-probe\n      name: " + id + "\n",
    );
    m.dsh.profile.bundles = [...(opts.selected || m.dsh.profile.bundles), id];
    save(join(dir, "package.json"), m);
    let log = "";
    child = spawn(
      bin,
      ["web", "--host", "127.0.0.1", "--port", "0", "--no-open"],
      {
        cwd: root,
        detached: true,
        env: {
          PATH: process.env.PATH,
          HOME: root,
          DSH_HOME: root,
          DSH_TELEMETRY_DISABLED: "1",
          PITSTOP_RESULT: file,
          PITSTOP_CHECK_PING: opts.ping ? "1" : "0",
          ...opts.env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    for (const stream of [child.stdout, child.stderr])
      stream!.on("data", (chunk) => {
        log = (log + chunk).slice(-65536);
      });
    let failed = false;
    child.on("error", () => {
      failed = true;
    });
    while (Date.now() - since < (opts.timeout ?? 60000)) {
      opts.signal?.throwIfAborted();
      if (failed) return empty("spawn-error");
      if (child.exitCode !== null || child.signalCode) {
        const reason = log.match(/(?:Error|Exception): ([^\n]+)/)?.[1];
        if (!reason || /EPERM|EADDRINUSE/.test(reason))
          return empty("boot-environment");
        const normalized = reason
          .replace(/\/[^ ]+/g, "path")
          .replace(/\d+/g, "#");
        return empty("boot:" + hash(normalized).slice(0, 16), "fail");
      }
      const url = log.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
      if (url && existsSync(file)) {
        const result = read<Probe & { error?: boolean }>(file);
        if (result.error) return empty("probe-unavailable");
        const response = await fetch(url, {
          signal: AbortSignal.timeout(3000),
          redirect: "manual",
        });
        await response.body?.cancel();
        if (response.status >= 500) return empty("web-unavailable");
        const failures = Object.entries(result.entries)
          .filter(([, phase]) => phase === "failed")
          .map(([key]) => key)
          .sort();
        return {
          ...empty(
            failures.length ? "init:" + failures.join(",") : "ready",
            failures.length ? "fail" : "pass",
          ),
          ...result,
        };
      }
      await sleep(60);
    }
    return empty("timeout");
  } finally {
    if (child?.pid) {
      const pid = child.pid;
      const kill = (signal: NodeJS.Signals) => {
        try {
          process.kill(-pid, signal);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
        }
      };
      if (child.exitCode === null && !child.signalCode) {
        const exit = once(child, "exit");
        kill("SIGTERM");
        const timer = setTimeout(() => kill("SIGKILL"), 2500);
        await exit;
        clearTimeout(timer);
      }
      kill("SIGKILL");
    }
    rmSync(root, { recursive: true, force: true });
  }
}
