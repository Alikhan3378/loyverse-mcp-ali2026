import { McpServer } from "@modelcontextprotocol/server";

import { createMcpHandler } from "agents/mcp/server";

import { env } from "cloudflare:workers";

import { z } from "zod";

type Bindings = {

  MCP_API_KEY?: string;

  LOYVERSE_ACCESS_TOKEN?: string;

};

const bindings = env as unknown as Bindings;

async function loyverseRequest(

  resource: string,

  method: "GET" | "POST",

  body?: unknown,

  limit?: number,

  cursor?: string

) {

  const token = bindings.LOYVERSE_ACCESS_TOKEN;

  if (!token) {

    throw new Error("LOYVERSE_ACCESS_TOKEN is missing");

  }

  const url = new URL(

    `https://api.loyverse.com/v1.0/${resource}`

  );

  if (limit) {

    url.searchParams.set("limit", String(limit));

  }

  if (cursor) {

    url.searchParams.set("cursor", cursor);

  }

  const response = await fetch(url.toString(), {

    method,

    headers: {

      Authorization: `Bearer ${token}`,

      Accept: "application/json",

      "Content-Type": "application/json",

    },

    ...(body ? { body: JSON.stringify(body) } : {}),

  });

  if (!response.ok) {

    const errorText = await response.text();

    throw new Error(

      `Loyverse API error ${response.status}: ${errorText}`

    );

  }

  return await response.json();

}

const variantSchema = z.object({

  sku: z.string().min(1).max(40),

  option1_value: z.string().max(20).optional(),

  option2_value: z.string().max(20).optional(),

  barcode: z.string().max(128).optional(),

  cost: z.number().min(0).optional(),

  purchase_cost: z.number().min(0).optional(),

  default_pricing_type: z.literal("FIXED").default("FIXED"),

  default_price: z.number().min(0),

});

const newItemSchema = {

  item_name: z.string().min(1).max(64),

  description: z.string().max(32768).optional(),

  category_id: z.string().uuid().optional(),

  track_stock: z.boolean().default(true),

  option1_name: z.string().max(64).optional(),

  option2_name: z.string().max(64).optional(),

  variants: z.array(variantSchema).min(1).max(200),

};

function createServer() {

  const server = new McpServer({

    name: "Loyverse Store",

    version: "2.0.0",

  });

  const readSchema = {

    limit: z.number().int().min(1).max(250).optional(),

    cursor: z.string().optional(),

  };

  server.registerTool(

    "list_products",

    {

      description: "Read products and prices from Loyverse",

      inputSchema: readSchema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseRequest("items", "GET", undefined, limit, cursor)

        ),

      }],

    })

  );

  server.registerTool(

    "list_inventory",

    {

      description: "Read stock levels from Loyverse",

      inputSchema: readSchema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseRequest("inventory", "GET", undefined, limit, cursor)

        ),

      }],

    })

  );

  server.registerTool(

    "list_customers",

    {

      description: "Read customers from Loyverse",

      inputSchema: readSchema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseRequest("customers", "GET", undefined, limit, cursor)

        ),

      }],

    })

  );

  server.registerTool(

    "list_sales",

    {

      description: "Read sales receipts from Loyverse",

      inputSchema: readSchema,

    },

    async ({ limit = 50, cursor }) => ({

      content: [{

        type: "text",

        text: JSON.stringify(

          await loyverseRequest("receipts", "GET", undefined, limit, cursor)

        ),

      }],

    })

  );

  // STEP 1: Preview a new product without changing Loyverse

  server.registerTool(

    "preview_new_item",

    {

      description:

        "Prepare and display a complete product creation preview. " +

        "This tool NEVER writes to Loyverse. Show the preview to the user " +

        "and wait for explicit approval before calling create_new_item.",

      inputSchema: newItemSchema,

    },

    async (data) => ({

      content: [{

        type: "text",

        text:

          "PRODUCT PREVIEW — NOT REGISTERED\n\n" +

          JSON.stringify(data, null, 2) +

          "\n\nNo changes have been made to Loyverse. " +

          "Ask the user for explicit confirmation before registration.",

      }],

    })

  );

  // STEP 2: Create the product only after explicit confirmation

  server.registerTool(

    "create_new_item",

    {

      description:

        "Create a product in Loyverse. " +

        "IMPORTANT: First call preview_new_item and show its result. " +

        "Only call this tool after the user explicitly approves the exact " +

        "product details. The confirmation field must be CONFIRM.",

      inputSchema: {

        ...newItemSchema,

        confirmation: z.literal("CONFIRM"),

      },

    },

    async ({ confirmation, ...data }) => {

      if (confirmation !== "CONFIRM") {

        throw new Error("Explicit confirmation is required");

      }

      const itemPayload = {

        item_name: data.item_name,

        description: data.description,

        category_id: data.category_id,

        track_stock: data.track_stock,

        option1_name: data.option1_name,

        option2_name: data.option2_name,

        variants: data.variants.map((variant) => ({

          sku: variant.sku,

          option1_value: variant.option1_value,

          option2_value: variant.option2_value,

          barcode: variant.barcode,

          cost: variant.cost ?? 0,

          purchase_cost: variant.purchase_cost ?? 0,

          default_pricing_type: "FIXED",

          default_price: variant.default_price,

        })),

      };

      const result = await loyverseRequest(

        "items",

        "POST",

        itemPayload

      );

      return {

        content: [{

          type: "text",

          text:

            "PRODUCT REGISTRATION RESULT\n\n" +

            JSON.stringify(result, null, 2),

        }],

      };

    }

  );

  return server;

}

const handler = createMcpHandler(createServer);

export default {

  fetch(

    request: Request,

    workerEnv: Bindings,

    ctx: ExecutionContext

  ) {

    if (request.method !== "OPTIONS") {

      const key = workerEnv.MCP_API_KEY;

      const auth = request.headers.get("Authorization");

      if (!key || auth !== `Bearer ${key}`) {

        return new Response("Unauthorized", {

          status: 401,

        });

      }

    }

    return handler(request, workerEnv, ctx);

  },

};
