import { defineTool } from "@deepseek-ai/dsh-tools";

export const inject = ["tools", "profileContext", "pluginManager"];
interface Context {
  profileContext: { name: string };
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
