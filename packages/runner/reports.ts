import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { read } from "../adapters/profile.js";
import { redact } from "../core/report.js";
import type { State } from "./state.js";
type Entry = Record<string, unknown>;
function get(dir: string, file: string) {
  const path = join(dir, file + ".json");
  return existsSync(path) ? read<Entry>(path) : undefined;
}
export function detail(s: State, id: string) {
  const dir = s.path(id);
  const report = get(dir, "report"),
    plan = get(dir, "plan"),
    result = get(dir, "result");
  if (!report && !plan && !result) throw Error("No such run");
  return redact({
    schemaVersion: 1,
    host: s.host,
    profile: "web",
    id,
    plan,
    report,
    result,
    limits: [
      "global tools only",
      "declared service edges only",
      "configuration hashes only",
      "no external data rollback",
    ],
  });
}
export function runs(s: State) {
  if (!existsSync(s.root)) return [];
  return readdirSync(s.root)
    .filter((id) => /^[a-f0-9-]{36}$/.test(id))
    .flatMap((id) => {
      const path = s.path(id),
        plan = get(path, "plan"),
        report = get(path, "report"),
        result = get(path, "result");
      if (!plan && !report) return [];
      const actions = ((plan?.actions as Entry[]) || []).map(
        ({ name, kind, spec }) => ({
          name,
          kind,
          target:
            typeof spec === "string" && spec.startsWith("/") ? "archive" : spec,
        }),
      );
      return [
        {
          id,
          actions,
          expires: plan?.expires,
          at: String(
            report?.at ||
              new Date(Number(plan?.expires) - 900000).toISOString(),
          ),
          status: result?.restored
            ? "restored"
            : plan?.status || report?.reason,
          decision: (report?.diff as Entry)?.decision,
          affected: plan?.affected,
        },
      ];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
