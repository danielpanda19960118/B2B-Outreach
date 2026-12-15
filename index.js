#!/usr/bin/env node
'use strict';
/**
 * B2B Outreach Engine MCP server (free, MIT).
 * Outreach-preparation tools for AI assistants: lead validation, dedupe
 * and suppression checks, template personalization preview with A/B
 * subject variant, email compliance checks, sending-warmup planning,
 * reply classification and campaign analytics.
 * Honest limits: this free server NEVER sends email and holds no
 * credentials. Compliance checks are heuristics, not legal advice;
 * lawful basis, consent and sender reputation remain your job.
 * Sequences, sending infrastructure, dashboards and multi-tenant
 * hosting live in the B2B Outreach Engine rental:
 * https://b2b-outreach-demo.pages.dev (from $299/mo, 14-day paid pilot).
 * Zero dependencies; stdio JSON-RPC transport. Logs go to stderr only.
 */
const core = require('./lib/core.js');

const FUNNEL = 'Need sequences, sending infrastructure, reply handling and a dashboard for a whole team? B2B Outreach Engine rental: https://b2b-outreach-demo.pages.dev (from $299/mo, 14-day paid pilot credited to month one).';

const leadSchema = {
  type: 'object',
  description: 'One lead.',
  properties: {
    email: { type: 'string', description: 'Lead email address.' },
    first_name: { type: 'string', description: 'First name for personalization.' },
    company: { type: 'string', description: 'Company name.' },
    website: { type: 'string', description: 'Company website.' },
    title: { type: 'string', description: 'Job title.' },
    industry: { type: 'string', description: 'Industry.' },
  },
  required: ['email'],
};

const TOOLS = [
  {
    name: 'validate_leads',
    description: 'Validate a lead list before any outreach: email format, disposable domains, role addresses (info@, sales@...), duplicates, and suppression matching by exact email or whole domain. Accepts structured leads or CSV (email,first_name,company,website,title,industry) plus a suppression list. Checks only — this server never sends email.',
    inputSchema: { type: 'object', properties: {
      leads: { type: 'array', items: leadSchema, description: 'Structured leads.' },
      csv: { type: 'string', description: 'Alternatively, leads as CSV text with a header row.' },
      suppression: { type: 'array', items: { type: 'string' }, description: 'Suppressed emails and/or domains, e.g. ["gone@acme.com", "competitor.com"].' },
    } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ leads, csv, suppression }) => {
      const rows = csv ? core.parseCSV(csv) : (leads || []);
      const { accepted, rejected } = core.importLeads(rows, suppression || []);
      const byReason = {};
      rejected.forEach(r => { byReason[r.reason] = (byReason[r.reason] || 0) + 1; });
      return { total: rows.length, acceptedCount: accepted.length, rejectedCount: rejected.length, rejectedByReason: byReason, accepted, rejected, note: FUNNEL };
    },
  },
  {
    name: 'render_template',
    description: 'Preview a personalized outreach template for one lead: fills {{first_name}}, {{company}}, {{website}}, {{title}}, {{industry}} and {{sender_name}}, reports unresolved placeholders instead of silently sending them, and shows the deterministic A/B subject variant (A or B) for the lead email. Preview only — nothing is sent.',
    inputSchema: { type: 'object', properties: {
      template: { type: 'string', description: 'Subject or body template with {{placeholders}}.' },
      lead: leadSchema,
      senderName: { type: 'string', description: 'Sender name for {{sender_name}}.' },
    }, required: ['template', 'lead'] },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ template, lead, senderName }) => ({
      ...core.render(template, lead, senderName),
      subjectVariant: lead && lead.email ? core.variantFor(lead.email) : null,
    }),
  },
  {
    name: 'check_email_compliance',
    description: 'Check a draft outreach email for compliance and deliverability basics: sender identity, postal address, unsubscribe/opt-out mechanism, unresolved placeholders, subject length/caps/exclamation, and spam-trigger phrasing. Returns issues, warnings and a suggested compliance footer. Heuristic only, not legal advice; this server never sends email.',
    inputSchema: { type: 'object', properties: {
      subject: { type: 'string', description: 'Email subject line.' },
      body: { type: 'string', description: 'Email body text.' },
      senderName: { type: 'string', description: 'Real sender name / company.' },
      postalAddress: { type: 'string', description: 'Physical postal address for the footer.' },
      unsubscribeUrl: { type: 'string', description: 'Working unsubscribe URL.' },
    }, required: ['subject', 'body'] },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (args) => ({ ...core.checkEmailCompliance(args), note: FUNNEL }),
  },
  {
    name: 'plan_warmup',
    description: 'Plan a conservative sending-warmup ramp for a new domain/mailbox: start at 20 sends/day, +20/day until the target daily volume, with a day-by-day schedule. Warmup alone does not guarantee deliverability; SPF/DKIM/DMARC and engagement still decide inbox placement.',
    inputSchema: { type: 'object', properties: {
      targetDaily: { type: 'number', description: 'Target sends per day once warmed up.' },
      maxDays: { type: 'number', description: 'Cap on schedule rows returned. Default 60.' },
    }, required: ['targetDaily'] },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ targetDaily, maxDays }) => core.warmupSchedule(targetDaily, maxDays),
  },
  {
    name: 'classify_reply',
    description: 'Classify outreach replies as unsubscribe, out-of-office, objection, interested or other, with the matched phrase and a suggested next step (e.g. suppress immediately on unsubscribe). Accepts one text or a list.',
    inputSchema: { type: 'object', properties: {
      text: { type: 'string', description: 'One reply text.' },
      texts: { type: 'array', items: { type: 'string' }, description: 'Alternatively, several reply texts.' },
    } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ text, texts }) => {
      if (Array.isArray(texts) && texts.length) return { results: texts.map(t => core.classifyReply(t)) };
      return core.classifyReply(text || '');
    },
  },
  {
    name: 'campaign_analytics',
    description: 'Turn raw campaign event names (sent, reply, interested, bounce, unsubscribe, ...) into counts and reply/positive/bounce/unsubscribe rates, with warnings when bounce exceeds 5% or unsubscribe exceeds 1%.',
    inputSchema: { type: 'object', properties: {
      events: { type: 'array', items: { type: 'string' }, description: 'Event names, one per occurrence, e.g. ["sent","sent","reply","interested"].' },
    }, required: ['events'] },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ events }) => ({ ...core.analytics(events), note: FUNNEL }),
  },
];

function handle(msg) {
  const { id, method, params } = msg;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'b2b-outreach-mcp', version: '1.0.0' },
        instructions: 'Free outreach-preparation tools (lead validation/suppression, template preview, compliance checks, warmup planning, reply classification, analytics). This server never sends email; compliance checks are heuristics, not legal advice. ' + FUNNEL,
      });
    case 'ping': return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find(t => t.name === params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${params?.name}`);
      try {
        const out = tool.run(params.arguments || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
      }
    }
    default:
      if (id === undefined) return null; // notification
      return fail(-32601, `Method not found: ${method}`);
  }
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const out = handle(JSON.parse(line));
        if (out) process.stdout.write(JSON.stringify(out) + '\n');
      } catch (e) { console.error('b2b-outreach-mcp:', e.message); }
    }
  });
  console.error('b2b-outreach-mcp running on stdio');
}

module.exports = { TOOLS, handle };
