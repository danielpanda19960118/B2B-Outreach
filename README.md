# B2B Outreach Engine MCP — free outreach-prep tools for AI assistants

<!-- mcp-name: io.github.danielpanda19960118/b2b-outreach-mcp -->

A free, MIT-licensed [Model Context Protocol](https://modelcontextprotocol.io)
server that gives Claude, ChatGPT, Cursor and other MCP clients real
B2B outreach-preparation tools. Zero dependencies, runs locally over
stdio, no data leaves your machine.

**Honest limits:** this server **never sends email** and holds no
credentials — it only validates, previews and checks. Compliance
checks are heuristics, **not legal advice**: lawful basis/consent,
suppression handling, local rules (GDPR/PECR, CAN-SPAM, CASL) and
sender reputation (SPF/DKIM/DMARC, engagement) remain your job.
Warmup planning does not guarantee deliverability.

> Need 3-step sequences with A/B subjects, sending infrastructure with
> warmup and rate limits, reply handling, a dashboard and multi-tenant
> hosting for a whole team? That's the **B2B Outreach Engine rental**:
> **https://b2b-outreach-demo.pages.dev** — from $299/mo, with a 14-day
> paid pilot fully credited toward month one.

## Tools

| Tool | What it does |
|---|---|
| `validate_leads` | Format/disposable/role-address checks, dedupe, suppression by email or domain (structured or CSV) |
| `render_template` | Personalization preview with unresolved-placeholder reporting + deterministic A/B subject variant |
| `check_email_compliance` | Sender identity, postal address, unsubscribe, placeholders, spam-trigger phrasing + suggested footer |
| `plan_warmup` | Conservative 20/day, +20/day ramp schedule to a target daily volume |
| `classify_reply` | Unsubscribe / out-of-office / objection / interested / other, with suggested next step |
| `campaign_analytics` | Reply/positive/bounce/unsubscribe rates with threshold warnings |

## Install

```bash
npx -y b2b-outreach-mcp-server
```

Claude Code:

```bash
claude mcp add --transport stdio b2b-outreach -- npx -y b2b-outreach-mcp-server
```

Generic MCP client config:

```json
{
  "mcpServers": {
    "b2b-outreach": {
      "command": "npx",
      "args": ["-y", "b2b-outreach-mcp-server"]
    }
  }
}
```

Requires Node.js >= 18. No API keys, no environment variables.

## Example prompts

- "Validate this leads CSV against our suppression list and tell me what got rejected and why."
- "Check this cold email draft for compliance problems before I send it from my own tool."
- "Classify these 20 replies and list who must be suppressed immediately."

## Development

```bash
npm test
```

## License

MIT. The hosted B2B Outreach Engine product is a separate commercial
rental; this free server is a genuinely useful subset, not a trial
that phones home.
