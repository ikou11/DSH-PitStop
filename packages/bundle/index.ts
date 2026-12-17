import { defineTool } from "@deepseek-ai/dsh-tools";

import type { IncomingMessage, ServerResponse } from "node:http";
import { State } from "../runner/state.js";
import { Operations } from "./operations.js";
import { redact } from "../core/report.js";
import { detail } from "../runner/reports.js";
export const inject = ["tools", "profileContext", "pluginManager", "webServer"];
interface Context {
  profileContext: { name: string; home: string };
  effect(fn: () => () => void, label: string): void;
  webServer: {
    register(options: {
      kind: string;
      path: string;
      auth: string;
      handler: (
        req: IncomingMessage,
        res: ServerResponse,
        peer?: { principal: { kind: string } },
      ) => Promise<void>;
    }): () => void;
  };
  pluginManager: {
    listBundles(options: object): Promise<
      Array<{
        name: string;
        version?: string;
        enabled: boolean;
        installed: boolean;
        availability: string;
      }>
    >;
  };
  tools: {
    register(tool: unknown): void;
    getAll(): readonly { name: string }[];
  };
}

export function apply(ctx: Context) {
  if (ctx.profileContext.name !== "web") return;
  const state = new State(ctx.profileContext.home, "0.3.0-rc.2");
  const doctor = () => redact(state.scan());
  const ops = new Operations(state);
  ctx.effect(() => () => ops.dispose(), "PitStop jobs");
  for (const [name, description, keys, fn] of [
    [
      "plan",
      "Draft an impact summary only. No write permission. Actions: enable, disable, repair, update, restore.",
      ["name", "action"],
      (a: Record<string, string>) => ops.draft(a.name, a.action),
    ],
    ["run_status", "Read the latest job and plan IDs", [], () => ops.status()],
    [
      "diff",
      "Read a saved run by ID without exposing raw logs",
      ["id"],
      (a: Record<string, string>) => detail(state, a.id),
    ],
  ] as const) {
    ctx.tools.register(
      defineTool({
        name: "dsh_pitstop_" + name,
        description,
        parameters: Object.fromEntries(
          keys.map((k) => [k, { type: "string", required: true }]),
        ),
        output: {
          schema: { type: "string" },
          render: (_, text) => [{ type: "text", text }],
        },
        async execute(args) {
          return JSON.stringify(redact(fn(args)));
        },
      }),
    );
  }
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "exact",
        path: "/pitstop/diagnostics",
        auth: "required",
        async handler(req, res, peer) {
          res.setHeader("Cache-Control", "no-store");
          if (peer?.principal.kind !== "owner") {
            res.writeHead(403).end();
            return;
          }
          try {
            await ops.serve(req, res);
          } catch {
            res.writeHead(500).end();
          }
        },
      }),
    "PitStop diagnostics",
  );
  ctx.tools.register(
    defineTool({
      name: "dsh_pitstop_doctor",
      description:
        "Inspect the current web profile for dependency, version and configuration problems without writing files.",
      parameters: {},
      output: {
        schema: { type: "string" },
        render: (_, text) => [{ type: "text", text }],
      },
      async execute() {
        return JSON.stringify(doctor());
      },
    }),
  );
  ctx.tools.register(
    defineTool({
      name: "dsh_pitstop_scan",
      description:
        "List enabled and installed dsh bundles, versions and plugin tool names. Read only.",
      parameters: {},
      output: {
        schema: { type: "string" },
        render: (_, text) => [{ type: "text", text }],
      },
      async execute() {
        const bundles = (await ctx.pluginManager.listBundles({}))
          .filter((row) => row.enabled || row.installed)
          .map(({ name, version, enabled, availability }) => ({
            name,
            version,
            enabled,
            availability,
          }));
        const tools = ctx.tools
          .getAll()
          .map((tool) => tool.name)
          .sort();
        return JSON.stringify({
          profile: ctx.profileContext.name,
          bundles,
          tools,
        });
      },
    }),
  );
}
