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
  cursor?: string,
  filters?: Record<string, string | number | boolean | undefined>
) {
  const token = bindings.LOYVERSE_ACCESS_TOKEN;

  if (!token) {
    throw new Error("LOYVERSE_ACCESS_TOKEN is missing");
  }

  const url = new URL(`https://api.loyverse.com/v1.0/${resource}`);

  if (limit) {
    url.searchParams.set("limit", String(limit));
  }

  if (cursor) {
    url.searchParams.set("cursor", cursor);
  }

  if (filters) {
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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

function textResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function createServer() {
  const server = new McpServer({
    name: "Loyverse Store",
    version: "2.1.0",
  });

  const readSchema = {
    limit: z.number().int().min(1).max(250).optional(),
    cursor: z.string().optional(),
  };

  // ACCOUNT DIAGNOSTICS â read-only
  server.registerTool(
    "get_merchant",
    {
      description:
        "Read the connected Loyverse merchant/account profile. Use for connection diagnostics.",
      inputSchema: {},
    },
    async () => textResult(await loyverseRequest("merchant/", "GET"))
  );

  server.registerTool(
    "list_stores",
    {
      description:
        "List all stores/branches in the connected Loyverse account.",
      inputSchema: readSchema,
    },
    async ({ limit = 50, cursor }) =>
      textResult(await loyverseRequest("stores", "GET", undefined, limit, cursor))
  );

  // PRODUCTS
  server.registerTool(
    "list_products",
    {
      description: "Read products and their variants/prices from Loyverse.",
      inputSchema: readSchema,
    },
    async ({ limit = 50, cursor }) =>
      textResult(await loyverseRequest("items", "GET", undefined, limit, cursor))
  );

  server.registerTool(
    "get_item_by_id",
    {
      description:
        "Read one exact product by its Loyverse item UUID. Does not change data.",
      inputSchema: {
        item_id: z.string().uuid(),
      },
    },
    async ({ item_id }) =>
      textResult(await loyverseRequest(`items/${item_id}`, "GET"))
  );

  server.registerTool(
    "list_variants",
    {
      description:
        "List product variants. Optional filters: item_ids, variant_ids, or sku. Use comma-separated IDs when supplying multiple IDs.",
      inputSchema: {
        ...readSchema,
        item_ids: z.string().optional(),
        variant_ids: z.string().optional(),
        sku: z.string().optional(),
      },
    },
    async ({ limit = 50, cursor, item_ids, variant_ids, sku }) =>
      textResult(
        await loyverseRequest("variants", "GET", undefined, limit, cursor, {
          items_ids: item_ids,
          variants_ids: variant_ids,
          sku,
        })
      )
  );

  // INVENTORY
  server.registerTool(
    "list_inventory",
    {
      description:
        "Read inventory levels from Loyverse. Optional filters can restrict results to store IDs or variant IDs (comma-separated).",
      inputSchema: {
        ...readSchema,
        store_ids: z.string().optional(),
        variant_ids: z.string().optional(),
      },
    },
    async ({ limit = 50, cursor, store_ids, variant_ids }) =>
      textResult(
        await loyverseRequest("inventory", "GET", undefined, limit, cursor, {
          store_ids,
          variant_ids,
        })
      )
  );

  server.registerTool(
    "get_variant_inventory",
    {
      description:
        "Read stock for one exact variant. Optionally restrict to one store. Read-only.",
      inputSchema: {
        variant_id: z.string().uuid(),
        store_ids: z.string().optional(),
      },
    },
    async ({ variant_id, store_ids }) =>
      textResult(
        await loyverseRequest("inventory", "GET", undefined, 250, undefined, {
          variant_ids: variant_id,
          store_ids,
        })
      )
  );

  // SALES
  server.registerTool(
    "list_sales",
    {
      description: "Read sales receipts from Loyverse.",
      inputSchema: readSchema,
    },
    async ({ limit = 50, cursor }) =>
      textResult(await loyverseRequest("receipts", "GET", undefined, limit, cursor))
  );

  // PRODUCT CREATION â preview first, then explicit approval
  server.registerTool(
    "preview_new_item",
    {
      description:
        "Prepare and display a complete product creation preview. NEVER writes to Loyverse. Show the preview and wait for explicit approval before calling create_new_item.",
      inputSchema: newItemSchema,
    },
    async (data) => ({
      content: [
        {
          type: "text",
          text:
            "PRODUCT PREVIEW â NOT REGISTERED\n\n" +
            JSON.stringify(data, null, 2) +
            "\n\nNo changes have been made to Loyverse. Ask the user for explicit confirmation before registration.",
        },
      ],
    })
  );

  server.registerTool(
    "create_new_item",
    {
      description:
        "Create a product in Loyverse. First call preview_new_item and show the result. Call this tool only after the user explicitly approves the exact product details. confirmation must be CONFIRM.",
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
          cost: variant.cost ?? variant.purchase_cost ?? 0,
          purchase_cost: variant.purchase_cost ?? variant.cost ?? 0,
          default_pricing_type: "FIXED",
          default_price: variant.default_price,
        })),
      };

      const result = await loyverseRequest("items", "POST", itemPayload);

      return {
        content: [
          {
            type: "text",
            text:
              "PRODUCT REGISTRATION RESULT\n\n" +
              JSON.stringify(result, null, 2),
          },
        ],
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
