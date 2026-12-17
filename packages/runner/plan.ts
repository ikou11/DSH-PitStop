import { join, basename } from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { valid } from "semver";
import { inspect, manifest, read, shipped, hash } from "../adapters/profile.js";
import {
  impact,
  validName,
  compatibility,
  type Manifest,
} from "../core/diagnostics.js";
import {
  State,
  copyProfile,
  fingerprint,
  policy,
  save,
  uuid,
} from "./state.js";

export interface Action {
  kind:
    "enable" | "disable" | "repair" | "lock" | "unlock" | "update" | "restore";
  name?: string;
  spec?: string;
}
interface Plan {
  id: string;
  baseline: string;
  host: string;
  actions: Action[];
  affected: string[];
  skipped: string[];
  expires: number;
  restart: boolean;
  candidate: string;
  status: "pending" | "applied" | "cancelled";
}
function exactSpec(name: string, spec: string) {
  if (valid(spec)) return name + "@" + spec;
  if (/^github:[\w.-]+\/[\w.-]+#[0-9a-f]{40}$/.test(spec)) return spec;
  if (spec.startsWith("/") && spec.endsWith(".tgz")) {
    const meta = JSON.parse(
      execFileSync("tar", ["-xOzf", spec, "package/package.json"], {
        encoding: "utf8",
        timeout: 5000,
        maxBuffer: 1024 * 1024,
      }),
    );
    if (meta.name === name && valid(meta.version)) return spec;
  }
  throw Error("Expected exact version, pinned Git commit or matching tgz");
}
export class Planner {
  constructor(
    public state: State,
    readonly binary: string,
  ) {}
  plan(id: string) {
    return read<Plan>(join(this.state.path(id), "plan.json"));
  }
  prepare(actions: Action[]) {
    if (!actions.length) throw Error("Empty plan");
    const s = this.state;
    s.init();
    const baseline = fingerprint(s.dir),
      id = uuid();
    const working = join(s.home, "profiles", "pitstop-" + id);
    const base = s.scan(),
      p = policy(s.dir);
    const before = manifest(s.dir);
    if (base.rows.some((r) => ["local", "link", "unknown"].includes(r.source)))
      throw Error("Linked or unknown packages are read-only");

    const skipped: string[] = [];
    if (actions.length > 1) {
      actions = actions.filter((a) => {
        if (a.kind === "update" && a.name && p.locked.includes(a.name)) {
          skipped.push(a.name);
          return false;
        }
        return true;
      });
      if (!actions.length) throw Error("All selected packages locked");
    }
    const names = actions.flatMap((a) => (a.name ? [a.name] : []));
    const affected = impact(base.edges, names);
    const dest = s.path(id);
    mkdirSync(dest, { mode: 0o700 });
    const pm = (args: string[]) =>
      execFileSync(
        this.binary,
        ["plugin", "--profile", basename(working), ...args],
        {
          cwd: working,
          env: {
            ...process.env,
            DSH_HOME: s.home,
            DSH_TELEMETRY_DISABLED: "1",
          },
          timeout: 90000,
          stdio: "pipe",
        },
      );
    try {
      copyProfile(s.dir, working);
      let selected = [...before.dsh.profile.bundles];
      for (const action of actions) {
        const { kind, name, spec } = action;
        if (kind === "restore" && spec && !name && actions.length === 1) {
          const files = s.verified(spec);
          rmSync(working, { recursive: true });
          copyProfile(files, working);
          selected = manifest(files).dsh.profile.bundles;
          Object.assign(p, policy(files));
          break;
        }
        if (kind === "repair") {
          if (!existsSync(join(working, "pnpm-lock.yaml")))
            throw Error("No lockfile");
          const lock = hash(readFileSync(join(working, "pnpm-lock.yaml")));
          pm([
            "install",
            "--frozen-lockfile",
            "--ignore-scripts",
            "--force",
            "--offline",
          ]);
          if (hash(readFileSync(join(working, "pnpm-lock.yaml"))) !== lock)
            throw Error("Unexpected lockfile change");
          continue;
        }
        if (
          !name ||
          !validName(name) ||
          shipped.includes(name) ||
          !Object.hasOwn(before.dependencies || {}, name)
        )
          throw Error("Not a managed package");
        const current = base.rows.find((r) => r.id === name);
        if (
          current?.source === "link" ||
          current?.source === "local" ||
          current?.source === "unknown"
        )
          throw Error("Unmanaged source");
        if (kind === "lock" || kind === "unlock") {
          p.locked = p.locked.filter((n) => n !== name);
          if (kind === "lock") p.locked.push(name);
        } else if (kind === "enable" || kind === "disable") {
          if (current?.kind !== "bundle") throw Error("Not a bundle");
          p.disabled = p.disabled.filter((n) => n !== name);
          if (kind === "disable") {
            selected = selected.filter((n) => n !== name);
            p.disabled.push(name);
          } else if (!selected.includes(name)) selected.push(name);
        } else if ((kind === "update" || kind === "restore") && spec) {
          if (p.locked.includes(name)) throw Error("Package locked");
          const snapshot = kind === "restore" ? s.verified(spec) : null;
          const item = snapshot
            ? read<Manifest>(
                join(snapshot, "node_modules", name, "package.json"),
              )
            : null;
          const source = snapshot
            ? manifest(snapshot).dependencies?.[name]
            : null;
          const target = item
            ? source?.startsWith("file:")
              ? source.slice(5)
              : item.version
            : spec;
          if (
            (current?.source === "archive" && !target.startsWith("/")) ||
            (current?.source === "git" && !target.startsWith("github:")) ||
            (current?.source === "npm" && !valid(target))
          )
            throw Error("Refusing an implicit source change");
          pm([
            "add",
            "--save-exact",
            "--ignore-scripts",
            exactSpec(name, target),
          ]);
          const installed = read<Manifest>(
            join(working, "node_modules", name, "package.json"),
          );
          if (
            !Object.hasOwn(manifest(working).dependencies || {}, name) ||
            installed.name !== name ||
            installed.version !==
              (item?.version || (valid(target) ? target : installed.version)) ||
            compatibility(installed, s.host).status === "fail"
          )
            throw Error("Rejected version");
          if (snapshot) {
            selected = selected.filter((n) => n !== name);
            const order = manifest(snapshot).dsh.profile.bundles.indexOf(name);
            if (order >= 0) selected.splice(order, 0, name);
          }
        } else throw Error("Unknown operation");
      }
      const full =
        actions.length === 1 &&
        actions[0].kind === "restore" &&
        !actions[0].name;
      if (!full) {
        const m = manifest(working);
        m.dsh.profile.bundles = selected;
        save(join(working, "package.json"), m);
        save(join(working, ".pitstop-policy.json"), p);
        for (const row of base.rows) {
          if (
            !row.declared ||
            names.includes(row.id) ||
            !("version" in row) ||
            !row.version
          )
            continue;
          const candidate = read<Manifest>(
            join(working, "node_modules", row.id, "package.json"),
          );
          if (candidate.version !== row.version)
            throw Error("Unrelated version changed");
        }
      }
      for (const name of Object.keys(manifest(working).dependencies || {})) {
        const meta = read<{ scripts?: Record<string, string> }>(
          join(working, "node_modules", name, "package.json"),
        );
        if (
          ["preinstall", "install", "postinstall", "prepare"].some(
            (key) => meta.scripts?.[key],
          ) &&
          (names.includes(name) || actions.some((a) => a.kind === "repair"))
        )
          throw Error("Build authorization required");
      }
      const report = inspect(working, s.host);
      if (
        !full &&
        Object.keys(manifest(working).dependencies || {})
          .sort()
          .join(",") !==
          Object.keys(before.dependencies || {})
            .sort()
            .join(",")
      )
        throw Error("Unexpected direct dependency change");
      if (
        report.findings.some(
          (f) =>
            f.status === "fail" &&
            report.rows.find((r) => r.id === f.pluginId)?.enabled,
        )
      )
        throw Error("Candidate failed checks");
      if (fingerprint(s.dir) !== baseline) throw Error("Baseline changed");
      const files = join(dest, "candidate");
      copyProfile(working, files);
      const plan: Plan = {
        id,
        baseline,
        actions,
        affected,
        skipped,
        expires: Date.now() + 900000,
        host: s.host,
        restart: true,
        candidate: fingerprint(files),
        status: "pending",
      };
      save(join(dest, "plan.json"), plan);
      return plan;
    } finally {
      rmSync(working, { recursive: true, force: true });
    }
  }
  apply(id: string, verify = false) {
    const s = this.state;
    return s.locked(() => {
      const plan = this.plan(id);
      const path = s.path(id),
        files = join(path, "candidate");
      if (
        plan.id !== id ||
        plan.status !== "pending" ||
        plan.host !== s.host ||
        Date.now() > plan.expires ||
        plan.baseline !== fingerprint(s.dir) ||
        plan.candidate !== fingerprint(files)
      )
        throw Error("Stale or invalid plan");
      const journal = join(s.root, "verify.json");
      if (existsSync(journal)) throw Error("Recovery pending");
      const backup = s.snapshot("before " + id);
      if (verify)
        save(journal, {
          id,
          backup: backup.id,
          target: plan.candidate,
          expected: plan.baseline,
        });
      const result = s.replace(files, plan.baseline);
      plan.status = "applied";
      save(join(path, "plan.json"), plan);
      return {
        id,
        backup: backup.id,
        hash: result,
        checks: s.scan().findings,
        restart: true,
      };
    });
  }
}
