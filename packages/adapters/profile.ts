import { readFileSync, existsSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, dirname, sep } from "node:path";
import { createHash } from "node:crypto";
import semver from "semver";
import {
  compatibility,
  validName,
  type Edge,
  type Manifest,
  type Status,
} from "../core/diagnostics.js";
export type Profile = {
  dependencies?: Record<string, string>;
  dsh: { profile: { bundles: string[] } };
};
export const shipped = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"];
export function read<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8"));
}
export function manifest(dir: string) {
  const data = read<Profile>(join(dir, "package.json"));
  if (!Array.isArray(data.dsh?.profile?.bundles))
    throw Error("Invalid web profile");
  for (const id of [
    ...data.dsh.profile.bundles,
    ...Object.keys(data.dependencies || {}),
  ])
    if (!validName(id)) throw Error("Invalid package name");
  return data;
}
export const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
function sourceOf(source: string) {
  if (source.startsWith("file:"))
    return source.endsWith(".tgz") ? "archive" : "local";
  if (source.startsWith("link:")) return "link";
  if (/^(github:|git\+|git:)/.test(source)) return "git";
  return semver.validRange(source) ? "npm" : "unknown";
}
export function inspect(
  dir: string,
  host: string,
  previous: string[] = [],
  intent: string[] = [],
) {
  const profile = manifest(dir);
  const active = profile.dsh.profile.bundles;
  const deps = profile.dependencies || {};
  const edges: Edge[] = [];
  const findings: {
    pluginId: string;
    ruleId: string;
    status: Status;
    expected: string;
    observed: string;
  }[] = [];
  const providers = new Map<string, string[]>();
  const required: [string, string][] = [];
  const modules = realpathSync(dir) + sep + "node_modules";
  const resolvePkg = (start: string, id: string) => {
    if (!validName(id)) return;
    for (
      let here = start;
      here.startsWith(realpathSync(dir));
      here = dirname(here)
    ) {
      const file = join(here, "node_modules", id, "package.json");
      if (existsSync(file) && realpathSync(file).startsWith(modules + sep))
        return file;
      if (here === realpathSync(dir)) break;
    }
  };
  const rows = [...new Set([...active, ...Object.keys(deps)])].map((id) => {
    const enabled = active.includes(id);
    const base = {
      id,
      enabled,
      loaded: "unknown",
      declared: Object.hasOwn(deps, id),
    };
    if (shipped.includes(id))
      return { ...base, source: "host", version: host, kind: "builtin" };
    if (!base.declared) {
      findings.push({
        pluginId: id,
        ruleId: "host-or-orphan",
        status: "unknown",
        expected: "runtime inventory",
        observed: "no local declaration",
      });
      return { ...base, source: "host-or-orphan", kind: "unknown" };
    }
    const source = sourceOf(deps[id]);
    const file = resolvePkg(realpathSync(dir), id);
    if (!file) {
      const linked =
        existsSync(join(modules, id)) &&
        lstatSync(join(modules, id)).isSymbolicLink();
      findings.push({
        pluginId: id,
        ruleId: "package",
        status: linked ? "unknown" : "fail",
        expected: "local manifest",
        observed: linked ? "external link" : "missing",
      });
      return { ...base, source, kind: "unknown" };
    }
    const pkg = read<Manifest>(file);
    const match = compatibility(pkg, host);
    if (match.status === "fail")
      findings.push({
        pluginId: id,
        ruleId: "compatibility",
        status: "fail",
        expected: match.requirements.join(" & "),
        observed: host,
      });
    if (
      pkg.dsh?.bundle &&
      !enabled &&
      previous.includes(id) &&
      !intent.includes(id)
    )
      findings.push({
        pluginId: id,
        ruleId: "selection",
        status: "unknown",
        expected: "previously enabled",
        observed: "absent",
      });
    if (enabled && !pkg.dsh?.bundle)
      findings.push({
        pluginId: id,
        ruleId: "bundle",
        status: "fail",
        expected: "bundle.patch",
        observed: "missing",
      });
    for (const [name, range] of Object.entries(pkg.dependencies || {})) {
      const target = resolvePkg(dirname(file), name);
      const version = target ? read<Manifest>(target).version : undefined;
      const status = !version
        ? "fail"
        : !semver.validRange(range)
          ? "unknown"
          : semver.satisfies(version, range)
            ? "pass"
            : "fail";
      edges.push({ from: id, to: name, kind: "dependency", status });
      if (status === "fail")
        findings.push({
          pluginId: id,
          ruleId: "dependency",
          status,
          expected: name + " " + range,
          observed: version || "missing",
        });
    }
    if (enabled) {
      for (const service of pkg.pitstop?.provides || [])
        providers.set(service, [...(providers.get(service) || []), id]);
      for (const service of pkg.pitstop?.requires || [])
        required.push([id, service]);
    }
    return {
      ...base,
      source,
      version: pkg.version,
      kind: pkg.dsh?.bundle ? "bundle" : "dependency",
      compatibility: match,
    };
  });
  for (const [id, key] of required) {
    const matches = providers.get(key) || [];
    for (const provider of matches)
      edges.push({
        from: id,
        to: provider,
        kind: matches.length === 1 ? "service" : "candidate",
        status: "unknown",
      });
    if (!matches.length)
      findings.push({
        pluginId: id,
        ruleId: "service",
        status: "unknown",
        expected: key,
        observed: "provider not declared",
      });
  }
  return {
    schemaVersion: 1,
    profile: "web",
    host,
    rows,
    edges,
    findings,
    capturedAt: new Date().toISOString(),
  };
}
