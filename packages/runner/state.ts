import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { hash, manifest, read, inspect } from "../adapters/profile.js";

export const managed = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "cordis.patch.yml",
  "cordis.yml",
  "node_modules",
  ".pitstop-policy.json",
];
export const uuid = () => randomUUID();
export function safeId(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid record id");
  return id;
}
export function save(path: string, value: unknown) {
  const tmp = path + "." + uuid();
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(tmp, path);
}
function digest(path: string): string {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return "-";
  if (info.isSymbolicLink()) return "@" + readlinkSync(path);
  if (info.isDirectory())
    return hash(
      JSON.stringify(
        readdirSync(path)
          .sort()
          .map((file) => [file, digest(join(path, file))]),
      ),
    );
  if (!info.isFile()) throw Error("Unsupported special file");
  return hash(readFileSync(path));
}
export function fingerprint(dir: string) {
  return hash(
    JSON.stringify(managed.map((file) => [file, digest(join(dir, file))])),
  );
}
export function copyProfile(from: string, to: string) {
  mkdirSync(to, { mode: 0o700, recursive: true });
  for (const file of managed) {
    const source = join(from, file);
    const info = lstatSync(source, { throwIfNoEntry: false });
    if (!info) continue;
    if (info.isSymbolicLink()) throw Error("Unsupported linked profile entry");
    cpSync(source, join(to, file), {
      recursive: true,
      verbatimSymlinks: true,
      errorOnExist: true,
      force: false,
    });
    if (info.isFile()) chmodSync(join(to, file), 0o600);
  }
}
export function policy(dir: string) {
  const file = join(dir, ".pitstop-policy.json");
  return existsSync(file)
    ? read<{ locked: string[]; disabled: string[] }>(file)
    : { locked: [], disabled: [] };
}
export interface Snapshot {
  id: string;
  at: string;
  reason: string;
  hash: string;
  host: string;
  enabled: string[];
  checks: string;
  schemaVersion: number;
}
export class State {
  dir: string;
  root: string;
  constructor(
    readonly home: string,
    readonly host: string,
  ) {
    this.dir = join(home, "profiles/web");
    this.root = join(home, "pitstop/web");
    for (const path of [
      home,
      join(home, "profiles"),
      this.dir,
      join(home, "pitstop"),
      this.root,
    ]) {
      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error("Symlinked profile unsupported");
    }
  }
  init() {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
  }
  path(id: string) {
    return join(this.root, safeId(id));
  }
  history() {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root)
      .filter(
        (id) =>
          /^[a-f0-9-]{36}$/.test(id) &&
          existsSync(join(this.root, id, "snapshot.json")),
      )
      .map((id) => read<Snapshot>(join(this.path(id), "snapshot.json")))
      .sort((a, b) => b.at.localeCompare(a.at));
  }
  scan() {
    return inspect(
      this.dir,
      this.host,
      this.history()[0]?.enabled,
      policy(this.dir).disabled,
    );
  }
  snapshot(reason = "manual") {
    this.init();
    const id = uuid(),
      dir = this.path(id);
    const before = fingerprint(this.dir);
    copyProfile(this.dir, join(dir, "files"));
    if (
      fingerprint(join(dir, "files")) !== before ||
      fingerprint(this.dir) !== before
    )
      throw Error("Snapshot mismatch");
    const snap: Snapshot = {
      id,
      at: new Date().toISOString(),
      reason,
      hash: before,
      host: this.host,
      enabled: manifest(this.dir).dsh.profile.bundles,
      checks: this.scan().findings.some((f) => f.status === "fail")
        ? "static-fail"
        : "static-only",
      schemaVersion: 1,
    };
    save(join(dir, "snapshot.json"), snap);
    return snap;
  }
  verified(id: string) {
    const path = this.path(id);
    const meta = read<Snapshot>(join(path, "snapshot.json"));
    const files = join(path, "files");
    if (
      meta.id !== id ||
      meta.host !== this.host ||
      meta.schemaVersion !== 1 ||
      fingerprint(files) !== meta.hash
    )
      throw Error("Invalid snapshot");
    return files;
  }
  // Only the recovery command may reclaim a lock from an exited writer.
  reclaim() {
    const lock = join(this.dir, "package.json.lock");
    if (!existsSync(lock)) return;
    const record = readFileSync(lock, "utf8");
    if (!/^[1-9]\d*\n$/.test(record)) throw Error("Unknown lock holder");
    try {
      process.kill(Number(record.trim()), 0);
      throw Error("Writer active");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    }
    const claim = lock + ".takeover-" + hash(record).slice(0, 16);
    writeFileSync(claim, "", { flag: "wx" });
    try {
      if (readFileSync(lock, "utf8") === record) rmSync(lock);
    } finally {
      rmSync(claim);
    }
  }
  resumePartial(original: string) {
    const file = join(this.root, "pending.json");
    if (!existsSync(file)) return;
    const j = read<{
      stage: string;
      expected: string;
      target: string;
      items: string[];
    }>(file);
    if (
      dirname(j.stage) !== this.root ||
      !j.stage.startsWith(join(this.root, "apply-")) ||
      !Array.isArray(j.items)
    )
      throw Error("Invalid journal");
    const oldHash = fingerprint(original);
    if (oldHash !== j.expected && oldHash !== j.target)
      throw Error("Unexpected backup");
    if (
      hash(JSON.stringify(managed.map((n, i) => [n, j.items[i]]))) !== j.target
    )
      throw Error("Invalid journal entries");
    for (const [i, name] of managed.entries()) {
      const now = digest(join(this.dir, name));
      const prior = digest(join(original, name));
      const previous = digest(join(j.stage, "previous", name));
      if (
        now !== prior &&
        now !== j.items[i] &&
        (previous === "-" || now !== previous) &&
        !(now === "-" && previous !== "-")
      )
        throw Error("Concurrent modification");
    }
    // Preserve material from the incomplete transaction, even if recovery is interrupted.
    renameSync(file, join(j.stage, "interrupted.json"));
    if (fingerprint(this.dir) !== oldHash)
      this.replace(original, fingerprint(this.dir));
  }
  locked<T>(fn: () => T) {
    const lock = join(this.dir, "package.json.lock");
    writeFileSync(lock, process.pid + "\n", { flag: "wx", mode: 0o600 });
    try {
      return fn();
    } finally {
      rmSync(lock);
    }
  }
  // Copy to a private directory on the same filesystem before replacing anything.
  replace(source: string, expected: string) {
    if (fingerprint(this.dir) !== expected) throw Error("Baseline changed");
    const stage = mkdtempSync(join(this.root, "apply-"));
    const old = join(stage, "previous");
    mkdirSync(old);
    const next = join(stage, "next");
    copyProfile(source, next);
    const target = fingerprint(next);
    if (target !== fingerprint(source) || fingerprint(this.dir) !== expected)
      throw Error("Concurrent modification");
    const journal = join(this.root, "pending.json");
    if (existsSync(journal)) throw Error("Recovery pending");
    save(journal, {
      stage,
      expected,
      target,
      items: managed.map((n) => digest(join(next, n))),
    });
    const changed: string[] = [];
    try {
      for (const file of managed) {
        const dst = join(this.dir, file);
        if (existsSync(dst)) renameSync(dst, join(old, file));
        changed.push(file);
        if (existsSync(join(next, file))) renameSync(join(next, file), dst);
      }
      if (fingerprint(this.dir) !== target)
        throw Error("Write verification failed");
    } catch (error) {
      for (const file of changed.reverse()) {
        const dst = join(this.dir, file);
        if (existsSync(dst)) renameSync(dst, join(next, file));
        if (existsSync(join(old, file))) renameSync(join(old, file), dst);
      }
      if (fingerprint(this.dir) !== expected) throw Error("Recovery pending");
      rmSync(journal);
      throw error;
    }
    rmSync(journal);
    rmSync(stage, { recursive: true });
    return target;
  }
}
