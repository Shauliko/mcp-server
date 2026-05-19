# MeiSIM MCP Server

Give your AI agent the ability to **provision real US carrier phone numbers** and receive SMS — directly from natural-language chat in Claude Desktop, Cursor, Zed, Continue, or any [Model Context Protocol](https://modelcontextprotocol.io/) client.

```
You: "Get me a US phone number, then sign up for Cash App with it.
      When the verification code arrives, paste it into the form."

Claude: [calls meisim_provision_number] Got it. Number: +1 (415) 555-1234.
        [navigates browser via Computer Use] Filling out Cash App signup...
        [calls meisim_get_sms after submitting form] SMS received: "Your Cash App code is 583921."
        [enters code] Account verified. ✓
```

## Why this exists

Twilio/Plivo/Telnyx give you VoIP numbers that get **flagged as fake** on Cash App, Venmo, Coinbase, Tinder, Stripe Atlas, OnlyFans, and most modern fraud-detection stacks. MeiSIM gives you **real AT&T, T-Mobile, MobileX prepaid lines** that pass every consumer-service VoIP check.

This MCP server is the thin layer that exposes that capability to any AI agent.

## Install

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "meisim": {
      "command": "npx",
      "args": ["-y", "meisim-mcp-server"],
      "env": {
        "MEISIM_API_KEY": "your-key-here"
      }
    }
  }
}
```

Restart Claude. The MeiSIM tools should appear in the chat compose box's tool list.

### Cursor

`Settings → MCP → + Add new MCP server`:

| Field | Value |
|---|---|
| Name | `meisim` |
| Type | `command` |
| Command | `npx -y meisim-mcp-server` |

Then set `MEISIM_API_KEY` in your Cursor environment.

### Zed

In `~/.config/zed/settings.json`:

```json
{
  "context_servers": {
    "meisim": {
      "command": {
        "path": "npx",
        "args": ["-y", "meisim-mcp-server"],
        "env": { "MEISIM_API_KEY": "your-key-here" }
      }
    }
  }
}
```

### Continue, OpenAI desktop, etc.

Any MCP client following the spec works. Point it at:
- **Command:** `npx -y meisim-mcp-server`
- **Env:** `MEISIM_API_KEY=...`

## Get an API key

Email **support@meisimusa.com** with subject `[API] MCP server access` — we'll send a key + your starter credit ($9 of free numbers to test) within hours during business hours (we're a Shabbat-observant business, so Friday afternoon through Saturday night replies happen Sunday morning).

## Tools exposed

| Tool | What it does |
|---|---|
| `meisim_list_plans` | List available US phone plans (carrier, price, data) |
| `meisim_provision_number` | Spin up a real US carrier number — eSIM QR + ICCID returned in ~60s |
| `meisim_get_sms` | Read incoming SMS on a provisioned number (for 2FA verification etc.) |
| `meisim_list_numbers` | List all numbers your account has |
| `meisim_refill_number` | Top up an existing prepaid line |
| `meisim_get_account` | Check balance + usage stats |

## Example agent flows

**SMS verification for sign-ups:**
> "Sign up for a Coinbase account using my email `agent@example.com`. When prompted for a phone, get a US number from MeiSIM, enter it, then wait for the SMS verification code and paste it in."

**Voice agent assignments:**
> "Create a phone number labeled `restaurant-booker-v2` and configure it to forward to `+14155551234`. I'll use that number from my Vapi agent."

**Cleanup:**
> "List all my MeiSIM numbers older than 30 days that I haven't used in the past week. Show me which ones are wasting money."

## Pricing

- **Indie tier**: $9/number, pay-as-you-go, first 5 free with any account
- **Growth**: $99/month for 15 numbers + $6/each beyond
- **Scale**: $499/month for 100 numbers + $4/each beyond

See https://www.meisimusa.com/api-for-ai-agents.html for full details.

## License

MIT — use this in your own AI agent product without restrictions.

## Support

- Email: support@meisimusa.com
- API docs: https://www.meisimusa.com/api-docs.html
- Issues / PRs: file at https://github.com/meisimusa/mcp-server
