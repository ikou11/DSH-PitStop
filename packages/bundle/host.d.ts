// Only the surface used on the verified dsh release. Resolved by the host.
declare module "@deepseek-ai/dsh-tools" {
  export function defineTool(definition: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    output: {
      schema: { type: "string" };
      render(args: unknown, value: string): { type: "text"; text: string }[];
    };
    execute(args: Record<string, string>): Promise<string>;
  }): unknown;
}
