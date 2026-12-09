import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
interface Env {

  MCP_API_KEY: string;

  LOYVERSE_ACCESS_TOKEN: string;

}

function createServer() {
	const server = new McpServer({
		name: "Authless Calculator",
		version: "1.0.0",
	});

	server.registerTool(
		"add",
		{ inputSchema: z.object({ a: z.number(), b: z.number() }) },
		async ({ a, b }) => ({
			content: [{ type: "text", text: String(a + b) }],
		}),
	);

	server.registerTool(
		"calculate",
		{
			inputSchema: z.object({
				operation: z.enum(["add", "subtract", "multiply", "divide"]),
				a: z.number(),
				b: z.number(),
			}),
		},
		async ({ operation, a, b }) => {
			let result: number;
			switch (operation) {
				case "add":
					result = a + b;
					break;
				case "subtract":
					result = a - b;
					break;
				case "multiply":
					result = a * b;
					break;
				case "divide":
					if (b === 0)
						return {
							content: [
								{
									type: "text",
									text: "Error: Cannot divide by zero",
								},
							],
						};
					result = a / b;
					break;
			}
			return { content: [{ type: "text", text: String(result) }] };
		},
	);

	return server;
}

const handler = createMcpHandler(createServer);

interface Env {

  MCP_API_KEY: string;

}

export default {

  async fetch(request: Request, env: Env, ctx: ExecutionContext) {

    if (request.method !== "OPTIONS") {

      const auth = request.headers.get("Authorization");

      const key = (env as unknown as { MCP_API_KEY?: string }).MCP_API_KEY;

      if (!key || auth !== `Bearer ${key}`) {

        return new Response("Unauthorized", { status: 401 });

      }

    }

    return handler(request, env, ctx);

  },

} satisfies ExportedHandler<Env>;
