#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 * MeiSIM USA — Model Context Protocol (MCP) server
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Exposes MeiSIM's telephony API as MCP tools so AI agents like
 * Claude Desktop, Cursor, Zed, Continue, and any MCP-compatible client
 * can use natural language to:
 *
 *   - Provision real US carrier phone numbers (AT&T, MobileX, T-Mobile)
 *   - List available plans and inventory
 *   - Read incoming SMS on a provisioned number
 *   - Top up an existing prepaid line
 *   - Get pricing for verification numbers
 *
 * ─────────────────────────────────────────────────────────────────────
 * QUICK START
 * ─────────────────────────────────────────────────────────────────────
 *
 *   1. Get an API key:    support@meisimusa.com
 *   2. Install:            npx @meisim/mcp-server
 *
 *   For Claude Desktop, add this to claude_desktop_config.json:
 *
 *     {
 *       "mcpServers": {
 *         "meisim": {
 *           "command": "npx",
 *           "args": ["-y", "@meisim/mcp-server"],
 *           "env": {
 *             "MEISIM_API_KEY": "your-key-here"
 *           }
 *         }
 *       }
 *     }
 *
 * Then in any Claude conversation:
 *   "Get me a US phone number, then use it to verify a Cash App account"
 *
 * ─────────────────────────────────────────────────────────────────────
 * ARCHITECTURE
 * ─────────────────────────────────────────────────────────────────────
 *
 * This server is a thin shim. All actual telephony work happens at
 * https://meisimusa-backend.vercel.app via the public REST API. The
 * server's job is to translate MCP tool calls into HTTP requests and
 * format responses as natural-language-friendly JSON the LLM can read.
 *
 * stdio transport is used (the MCP default) so the server is launched
 * as a subprocess by the AI client. No network listener, no auth
 * complexity on the MCP side — the API key in env vars is the only
 * credential needed.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const BACKEND   = process.env.MEISIM_BACKEND_URL || 'https://meisimusa-backend.vercel.app';
const API_KEY   = process.env.MEISIM_API_KEY;
const VERSION   = '0.1.0';

if (!API_KEY) {
  // We don't throw — that prevents the MCP client from seeing useful
  // error messages. Instead we expose a dummy tool that returns the setup
  // instructions when the LLM tries to use it.
  console.error('[meisim-mcp] WARNING: MEISIM_API_KEY env var is not set.');
  console.error('[meisim-mcp] All tools will return setup instructions until configured.');
  console.error('[meisim-mcp] Get a key at: support@meisimusa.com');
}

// ── Tool definitions ────────────────────────────────────────────────────
// These are what shows up in the Claude / Cursor / Zed tool palette. Keep
// descriptions LLM-friendly: explain what each tool does in plain English
// so the AI knows when to use it, and what each parameter means in context.
const TOOLS = [
  {
    name: 'meisim_list_plans',
    description: 'List the US phone plans available for provisioning. Returns carrier (AT&T, T-Mobile, MobileX), monthly/one-time price, included data, and a plan ID to use with meisim_provision_number. Use this first to find the right plan for the user\'s needs (e.g. cheapest, unlimited, longest validity).',
    inputSchema: {
      type: 'object',
      properties: {
        country: {
          type: 'string',
          description: 'ISO country code, e.g. "US". Default "US".',
          default: 'US',
        },
        max_price_usd: {
          type: 'number',
          description: 'Maximum monthly price in USD. Leave empty for no limit.',
        },
      },
    },
  },
  {
    name: 'meisim_provision_number',
    description: 'Provision a real US carrier phone number. Returns the new phone number, eSIM QR code (base64 PNG), ICCID, and LPA activation string. Use after meisim_list_plans to pick a plan. Provisioning takes 30-90 seconds. The number passes VoIP-detection on Cash App, Coinbase, Tinder, banking apps, etc.',
    inputSchema: {
      type: 'object',
      properties: {
        plan_id: {
          type: 'string',
          description: 'Plan ID returned by meisim_list_plans, e.g. "p3:1:123".',
        },
        label: {
          type: 'string',
          description: 'Internal label to identify what this number is for, e.g. "cash-app-verification-agent-2024". Helps you track usage later.',
        },
        webhook_url: {
          type: 'string',
          description: 'Optional URL we POST to when SMS arrives on this number. Useful if your agent needs real-time SMS notifications. If absent, poll with meisim_get_sms instead.',
        },
      },
      required: ['plan_id'],
    },
  },
  {
    name: 'meisim_get_sms',
    description: 'Get incoming SMS messages received by a previously-provisioned number. Returns up to 50 most-recent messages. Use this when waiting for a 2FA verification code or any SMS the user is expecting. Poll every 3-5 seconds — most verification SMS arrive within 30 seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        number_id: {
          type: 'string',
          description: 'The number ID returned by meisim_provision_number.',
        },
        since_iso: {
          type: 'string',
          description: 'ISO timestamp — only return messages received after this time. Useful for polling without seeing already-processed messages.',
        },
      },
      required: ['number_id'],
    },
  },
  {
    name: 'meisim_list_numbers',
    description: 'List all phone numbers currently provisioned under your API key. Returns the number, plan, label, current status (active/expired/refilling), and the date it was provisioned. Use to find a number the user mentioned ("the one I got for Cash App last week").',
    inputSchema: {
      type: 'object',
      properties: {
        label_contains: {
          type: 'string',
          description: 'Filter to numbers whose label contains this substring (case-insensitive).',
        },
      },
    },
  },
  {
    name: 'meisim_refill_number',
    description: 'Top up an existing prepaid number with additional data/airtime. Use when a number is running low or expiring. Returns the new expiration date.',
    inputSchema: {
      type: 'object',
      properties: {
        number_id: {
          type: 'string',
          description: 'The number ID to refill.',
        },
        amount_usd: {
          type: 'number',
          description: 'Refill amount in USD. Common values: 10, 20, 50.',
        },
      },
      required: ['number_id', 'amount_usd'],
    },
  },
  {
    name: 'meisim_get_account',
    description: 'Get the current account balance, recent transactions, and API key usage stats. Use when the user asks "how much do I have left" or "how much did I spend on numbers this month".',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

// ── HTTP helper ─────────────────────────────────────────────────────────
// Tiny fetch wrapper that handles auth headers, JSON parsing, and turns
// non-OK responses into structured errors the LLM can read.
async function meisimRequest(method, path, body) {
  if (!API_KEY) {
    return {
      error: 'setup_required',
      message: 'No API key configured. The user needs to: ' +
               '(1) email support@meisimusa.com to request an API key, then ' +
               '(2) set MEISIM_API_KEY environment variable in their MCP client config ' +
               '(e.g. claude_desktop_config.json on Claude Desktop). ' +
               'Once configured, restart the MCP client.',
      docs_url: 'https://www.meisimusa.com/api-for-ai-agents.html',
    };
  }
  const url = BACKEND + path;
  const opts = {
    method,
    headers: {
      'Authorization': 'Bearer ' + API_KEY,
      'Content-Type':  'application/json',
      'User-Agent':    'meisim-mcp-server/' + VERSION,
    },
  };
  if (body) opts.body = JSON.stringify(body);
  try {
    const resp = await fetch(url, opts);
    const text = await resp.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (_) { /* not JSON */ }
    if (!resp.ok) {
      return {
        error: 'http_' + resp.status,
        message: parsed?.error || parsed?.message || text.slice(0, 500),
        status: resp.status,
      };
    }
    return parsed || { raw: text };
  } catch (e) {
    return {
      error: 'network',
      message: 'Network error reaching MeiSIM backend: ' + (e?.message || String(e)),
    };
  }
}

// ── Tool implementations ────────────────────────────────────────────────
// Each maps an MCP tool call to one or more HTTP calls. Return values must
// be JSON-serializable. We deliberately keep responses concise (LLMs pay
// per token for context) but include enough fields for follow-up tool use.
const TOOL_IMPLS = {
  async meisim_list_plans({ country = 'US', max_price_usd }) {
    const data = await meisimRequest('GET', '/mm/products?country=' + encodeURIComponent(country));
    if (data.error) return data;
    const plans = (data.products || data || [])
      .filter(p => {
        if (max_price_usd == null) return true;
        return Number(p.retailPrice || 0) <= max_price_usd;
      })
      .slice(0, 20)
      .map(p => ({
        plan_id:      p.productId,
        title:        (p.productDetails || []).find(d => d.name === 'PLAN_TITLE')?.value || p.providerName,
        carrier:      p.providerName || 'unknown',
        price_usd:    Number(p.retailPrice || 0),
        data_limit:   (p.productDetails || []).find(d => d.name === 'PLAN_DATA_LIMIT')?.value || 'see plan',
        validity_days:(p.productDetails || []).find(d => d.name === 'VALIDITY_IN_DAYS')?.value || 'see plan',
      }));
    return { plans, count: plans.length };
  },

  async meisim_provision_number({ plan_id, label, webhook_url }) {
    return meisimRequest('POST', '/v1/numbers/provision', { plan_id, label, webhook_url });
  },

  async meisim_get_sms({ number_id, since_iso }) {
    const q = since_iso ? '?since=' + encodeURIComponent(since_iso) : '';
    return meisimRequest('GET', '/v1/numbers/' + encodeURIComponent(number_id) + '/messages' + q);
  },

  async meisim_list_numbers({ label_contains }) {
    const q = label_contains ? '?label=' + encodeURIComponent(label_contains) : '';
    return meisimRequest('GET', '/v1/numbers' + q);
  },

  async meisim_refill_number({ number_id, amount_usd }) {
    return meisimRequest('POST', '/v1/numbers/' + encodeURIComponent(number_id) + '/refill', { amount_usd });
  },

  async meisim_get_account() {
    return meisimRequest('GET', '/v1/account');
  },
};

// ── MCP server wiring ───────────────────────────────────────────────────
const server = new Server(
  { name: 'meisim-mcp-server', version: VERSION },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  const impl = TOOL_IMPLS[name];
  if (!impl) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'unknown_tool', tool: name }) }],
      isError: true,
    };
  }
  try {
    const result = await impl(args || {});
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      isError: !!result.error,
    };
  } catch (e) {
    return {
      content: [{ type: 'text', text: JSON.stringify({
        error: 'exception',
        tool: name,
        message: e?.message || String(e),
      }) }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
// Server runs until parent process kills it. stderr is fine for diagnostics;
// stdout is reserved for MCP protocol messages.
console.error('[meisim-mcp] Server started — MeiSIM tools available to MCP client.');
