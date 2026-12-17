import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { valid } from "semver";
import { State, safeId } from "../runner/state.js";
import { Planner, type Action } from "../runner/plan.js";
import { runs, detail } from "../runner/reports.js";
import { simulate, bisect } from "../runner/verify.js";
import { redact, markdown } from "../core/report.js";
import { validName, impact } from "../core/diagnostics.js";
const desktop =
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";

type Intent = {
  op: string;
  id?: string;
  name?: string;
  version?: string;
  critical?: string[];
  nonce?: string;
};
export class Operations {
  readonly planner: Planner;
  readonly nonce = randomUUID();
  private job?: {
    op: string;
    startedAt: string;
    phase: string;
    id?: string;
    message?: string;
  };
  private controller?: AbortController;
  constructor(readonly state: State) {
    this.planner = new Planner(
      state,
      process.env.DSH_BIN || (existsSync(desktop) ? desktop : "dsh"),
    );
  }
  summary() {
    const s = this.state;
    const report = s.scan();
    return {
      report: {
        ...report,
        rows: report.rows.map((row) => ({
          ...row,
          affected: impact(report.edges, [row.id]).filter(
            (id) => id !== row.id,
          ),
        })),
      },
      history: s.history(),
      runs: runs(s),
      job: this.job,
      nonce: this.nonce,
      pending: existsSync(join(s.root, "verify.json")),
    };
  }
  status() {
    return { job: this.job, runs: runs(this.state).slice(0, 10) };
  }
  draft(name: string, action: string) {
    const report = this.state.scan();
    const row = report.rows.find(
      (row) => row.id === name && row.declared && row.kind === "bundle",
    );
    if (
      !row ||
      !["enable", "disable", "repair", "update", "restore"].includes(action)
    )
      throw Error("Unknown target");
    return {
      action,
      name,
      affected: impact(report.edges, [name]),
      restart: true,
      approval: "Review in PitStop. No changes made.",
    };
  }
  private run(input: Intent) {
    const { op, id, name, version, critical = [] } = input;
    if (op === "cancel") {
      if (!this.controller) throw Error("No cancellable job");
      this.controller.abort();
      return;
    }
    if (this.controller) throw Error("Busy");
    if (name !== undefined && (!validName(name) || typeof name !== "string"))
      throw Error("Invalid name");
    if (id !== undefined && op !== "plan") safeId(id);
    if (op === "snapshot") {
      this.state.locked(() => this.state.snapshot());
      return;
    }
    if (op === "plan" || op === "restore") {
      if (
        op === "plan" &&
        !["enable", "disable", "repair", "lock", "unlock", "update"].includes(
          input.id || "",
        )
      )
        throw Error("Unknown action");
      const action: Action =
        op === "restore"
          ? { kind: "restore", name, spec: safeId(id || "") }
          : { kind: id as Action["kind"], name };
      if (action.kind === "update") {
        if (
          !version ||
          valid(version) !== version ||
          this.state.scan().rows.find((r) => r.id === name)?.source !== "npm"
        )
          throw Error("Exact registry version required");
        action.spec = version;
      }
      this.planner.prepare([action]);
      return;
    }
    if (op !== "simulate" && op !== "bisect") throw Error("Unknown operation");
    if (
      !Array.isArray(critical) ||
      critical.length > 32 ||
      critical.some(
        (key) => typeof key !== "string" || !/^[-.\w]{1,128}$/.test(key),
      )
    )
      throw Error("Invalid check");
    if (op === "simulate") safeId(id || "");
    const controller = (this.controller = new AbortController());
    this.job = {
      op,
      startedAt: new Date().toISOString(),
      phase: "running",
      id,
    };
    const opts = {
      signal: controller.signal,
      progress: (step: string) => {
        this.job!.message = step;
      },
    };
    const task =
      op === "simulate"
        ? simulate(this.planner, safeId(id || ""), critical, opts)
        : bisect(this.planner, opts);
    task
      .then((report) => {
        Object.assign(this.job!, { phase: "done", id: report.id });
      })
      .catch(() => {
        this.job!.phase = controller.signal.aborted ? "cancelled" : "failed";
      })
      .finally(() => {
        this.controller = undefined;
      });
  }
  dispose() {
    this.controller?.abort();
  }
  async serve(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "GET") {
      const id = url.searchParams.get("run");
      if (id) {
        const record = detail(this.state, id);
        if (url.searchParams.get("format") === "markdown") {
          res.setHeader("Content-Type", "text/markdown;charset=utf-8");
          res.end(markdown(record));
          return;
        }
        res.end(JSON.stringify(record));
        return;
      }
    } else if (req.method === "POST") {
      if (
        req.headers["content-type"] !== "application/json" ||
        req.headers["x-pitstop-confirm"] !== this.nonce ||
        req.headers["sec-fetch-site"] !== "same-origin" ||
        !req.headers.origin ||
        new URL(req.headers.origin).host !== req.headers.host
      ) {
        res.writeHead(403).end();
        return;
      }
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        if (raw.length > 4096) {
          res.writeHead(413).end();
          return;
        }
      }
      this.run(JSON.parse(raw));
    } else {
      res.writeHead(405).end();
      return;
    }
    res.end(JSON.stringify(redact(this.summary())));
  }
}
