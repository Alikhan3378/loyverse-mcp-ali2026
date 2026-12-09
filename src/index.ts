import { McpServer } from "@modelcontextprotocol/server";

import { createMcpHandler } from "agents/mcp/server";

import { env } from "cloudflare:workers";

import { z } from "zod";

type Bindings = {

  MCP_API_KEY?: string;

  LOYVERSE_ACCESS_TOKEN?: string;

};

const bindings = env as unknown as Bindings;

async function loyverseGet(

  resource: string,

  limit: number,

  cursor?: string

) {

  const token = bindings.LOYVERSE_ACCESS_TOKEN;

  if (!token) {

    throw new Error("LOYVERSE_ACCESS_TOKEN is missing");

  }

  const url = new URL(

    `https://api.loyverse.com/v1.0/${resource}`

  );

  url.searchParams.set("limit", String(limit));

  if (cursor) {

    url.searchParams.set("cursor", cursor);

  }

  const response = await fetch(url.toString(), {

    method: "GET",

    headers: {

      Authorization: `Bearer ${token}`,

      Accept: "application/json",

    },

  });

  if (!response.ok) {

    throw new Error(

      `Loyverse API error: ${response.status}`

    );

  }

  return await response.json();

}

function createServer() {

  const server = new McpServer({

    name: "Loyverse Store",

    version: "1.0.0",

  });

  const schema = {

    limit: z.number().int().min(1).max(250).optional(),

    cursor: z.string().optional(),

  };

  server.registerTool(

    "list_products",

    {

      description: "Read products and prices from Loyverse",

      inputSchema: schema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseGet("items", limit, cursor)

        ),

      }],

    })

  );

  server.registerTool(

    "list_inventory",

    {

      description: "Read stock levels from Loyverse",

      inputSchema: schema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseGet("inventory", limit, cursor)

        ),

      }],

    })

  );

  server.registerTool(

    "list_customers",

    {

      description: "Read customers from Loyverse",

      inputSchema: schema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseGet("customers", limit, cursor)

        ),

      }],

    })

  );

  server.registerTool(

    "list_sales",

    {

      description: "Read sales receipts from Loyverse",

      inputSchema: schema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseGet("receipts", limit, cursor)

        ),

      }],

    })

  );

  return server;

}

const handler = createMcpHandler(createServer);

export default {

  fetch(request: Request, workerEnv: Bindings, ctx: ExecutionContext) {

    if (request.method !== "OPTIONS") {

      const key = workerEnv.MCP_API_KEY;

      const auth = request.headers.get("Authorization");

      if (!key || auth !== `Bearer ${key}`) {

        return new Response("Unauthorized", { status: 401 });

      }

    }

    return handler(request, workerEnv, ctx);

  },

};
