import semver from "semver";
export type Status = "pass" | "fail" | "unknown" | "skipped";
export interface Manifest {
  name: string;
  version: string;
  engines?: { dsh?: string };
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  dsh?: { bundle?: { patch: string } };
  pitstop?: { requires?: string[]; provides?: string[] };
}
export function validName(name: string) {
  return /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name);
}
export function compatibility(
  pkg: Manifest,
  host: string,
): { status: Status; requirements: string[] } {
  const invalid = {
    status: "fail" as const,
    requirements: ["invalid manifest"],
  };
  const object = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value);
  const requirements: string[] = [];
  if ("engines" in pkg && !object(pkg.engines)) return invalid;
  if (pkg.engines && Object.hasOwn(pkg.engines, "dsh")) {
    if (typeof pkg.engines.dsh !== "string") return invalid;
    requirements.push(pkg.engines.dsh);
  } else if ("peerDependencies" in pkg) {
    if (!object(pkg.peerDependencies)) return invalid;
    for (const [id, range] of Object.entries(pkg.peerDependencies!)) {
      if (typeof range !== "string") return invalid;
      if (/^@deepseek-ai\/dsh(?:-|$)/.test(id))
        requirements.push(/^workspace:[~*^]$/.test(range) ? host : range);
    }
  }
  return {
    requirements,
    status: !requirements.length
      ? "unknown"
      : requirements.every(
            (range) =>
              range.trim() &&
              semver.satisfies(host, range, { includePrerelease: true }),
          )
        ? "pass"
        : "fail",
  };
}
export function recommend(
  packages: Manifest[],
  host: string,
  locked = false,
  preview = false,
) {
  const ordered = packages
    .filter((p) => semver.valid(p.version))
    .sort((a, b) => semver.rcompare(a.version, b.version));
  const choices = ordered.map((pkg) => {
    const match = compatibility(pkg, host);
    return {
      version: pkg.version,
      ...match,
      skip: locked
        ? "locked"
        : !preview && semver.prerelease(pkg.version)
          ? "prerelease"
          : match.status === "fail"
            ? "incompatible"
            : match.status === "unknown"
              ? "unknown"
              : null,
    };
  });
  return {
    latest: choices[0]?.version,
    recommended: choices.find((c) => !c.skip)?.version,
    choices,
  };
}
export interface Edge {
  from: string;
  to: string;
  kind: "dependency" | "service" | "candidate";
  status: Status;
}
export function impact(edges: Edge[], seeds: string[]) {
  const affected = new Set(seeds);
  let size = 0;
  while (size !== affected.size) {
    size = affected.size;
    for (const edge of edges)
      if (edge.kind !== "candidate" && affected.has(edge.to))
        affected.add(edge.from);
  }
  return [...affected];
}
