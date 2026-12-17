export type Probe = {
  status: "pass" | "fail" | "unknown";
  signature: string;
  tools: Record<string, { required: string[]; types: Record<string, string> }>;
  ping?: "pass" | "fail" | "unknown";
  entries: Record<string, string>;
  elapsed: number;
};
export function compare(a: Probe, b: Probe, critical: string[]) {
  const added = Object.keys(b.tools).filter((n) => !Object.hasOwn(a.tools, n));
  const removed = Object.keys(a.tools).filter(
    (n) => !Object.hasOwn(b.tools, n),
  );
  const changed = Object.keys(a.tools).filter(
    (n) =>
      Object.hasOwn(b.tools, n) &&
      JSON.stringify(a.tools[n]) !== JSON.stringify(b.tools[n]),
  );
  const tightened = changed.filter((n) => {
    const old = a.tools[n],
      next = b.tools[n];
    return (
      next.required.some((k) => !old.required.includes(k)) ||
      Object.keys(old.types).some((k) => next.types[k] !== old.types[k])
    );
  });
  const missing = critical.filter((n) => !Object.hasOwn(b.tools, n));
  const incomplete =
    a.status !== "pass" ||
    b.status === "unknown" ||
    critical.some((n) => !Object.hasOwn(a.tools, n)) ||
    a.ping === "unknown" ||
    b.ping === "unknown";
  const regression =
    b.status === "fail" ||
    missing.length > 0 ||
    tightened.length > 0 ||
    b.ping === "fail";
  return {
    added,
    removed,
    changed,
    tightened,
    missing,
    decision:
      incomplete || a.ping === "fail"
        ? "unknown"
        : regression
          ? "regression"
          : "pass",
  };
}
export async function isolate(
  names: string[],
  run: (ids: string[]) => Promise<Probe>,
  close: (ids: string[]) => string[] = (ids) => ids,
  limit = 48,
) {
  const attempts: { ids: string[]; signature: string; elapsed: number }[] = [];
  const cache = new Map<string, Probe>();
  async function probe(ids: string[], fresh = false) {
    const selected = close(ids);
    const key = JSON.stringify(selected);
    if (!fresh && cache.has(key)) return cache.get(key)!;
    if (attempts.length >= limit) throw Error("Attempt budget exhausted");
    const r = await run(selected);
    attempts.push({
      ids: selected,
      signature: r.signature,
      elapsed: r.elapsed,
    });
    cache.set(key, r);
    return r;
  }
  const done = (reason: string, candidate?: string) => ({
    reason,
    candidate,
    attempts,
  });
  const original = await probe(names);
  if (original.status !== "fail")
    return done(original.status === "pass" ? "not-reproduced" : "inconclusive");
  const same = (r: Probe) =>
    r.status === "fail" && r.signature === original.signature;
  if (!same(await probe(names, true))) return done("unstable");
  if ((await probe([])).status !== "pass") return done("base-failure");
  let candidates = names;
  while (candidates.length > 1) {
    const mid = Math.ceil(candidates.length / 2);
    const left = candidates.slice(0, mid),
      right = candidates.slice(mid);
    const results = [];
    for (const group of [left, right]) {
      if (close(group).length >= close(candidates).length)
        return done("dependency-cycle");
      results.push(await probe(group));
    }
    if (results.some((r) => r.status !== "pass" && !same(r)))
      return done("different-failure");
    if (same(results[0]) === same(results[1]))
      return done(same(results[0]) ? "multiple" : "combination");
    candidates = same(results[0]) ? left : right;
  }
  const candidate = candidates[0];
  if (!candidate) return done("inconclusive");
  const off = names.filter((n) => n !== candidate);
  if (close(off).includes(candidate)) return done("required-dependency");
  for (let i = 0; i < 2; i++) {
    if (
      !same(await probe(names, true)) ||
      (await probe(off, true)).status !== "pass"
    )
      return done("unstable");
  }
  return done("confirmed", candidate);
}
