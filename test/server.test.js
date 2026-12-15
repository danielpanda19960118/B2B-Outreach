'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { TOOLS, handle } = require('../index.js');

const call = (name, args) => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.strictEqual(r.result.isError, false, JSON.stringify(r));
  return r.result.structuredContent;
};

test('tools/list exposes six documented read-only tools', () => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.strictEqual(r.result.tools.length, 6);
  assert.strictEqual(TOOLS.length, 6);
  for (const t of r.result.tools) {
    assert.ok(t.description.length > 40, t.name);
    assert.strictEqual(t.annotations.readOnlyHint, true);
    assert.strictEqual(t.annotations.openWorldHint, false);
  }
});

test('validate_leads dedupes, suppresses by domain, rejects role/disposable/invalid', () => {
  const csv = [
    'email,first_name,company',
    'ava@northwind.example,Ava,Northwind',
    'ava@northwind.example,Ava,Northwind',
    'info@acme.example,,Acme',
    'ben@competitor.example,Ben,Competitor',
    'x@mailinator.com,X,Temp',
    'not-an-email,Y,Bad',
  ].join('\n');
  const out = call('validate_leads', { csv, suppression: ['competitor.example'] });
  assert.strictEqual(out.acceptedCount, 1);
  assert.strictEqual(out.rejectedByReason.duplicate, 1);
  assert.strictEqual(out.rejectedByReason.role_address, 1);
  assert.strictEqual(out.rejectedByReason.suppressed, 1);
  assert.strictEqual(out.rejectedByReason.disposable_domain, 1);
  assert.strictEqual(out.rejectedByReason.invalid_email, 1);
  assert.ok(/b2b-outreach-demo/.test(out.note));
});

test('render_template fills placeholders, reports leftovers, stable A/B variant', () => {
  const args = {
    template: 'Hi {{first_name}} at {{company}} — {{unknown_thing}}',
    lead: { email: 'ava@northwind.example', first_name: 'Ava', company: 'Northwind' },
    senderName: 'Daniel',
  };
  const a = call('render_template', args);
  assert.ok(a.text.startsWith('Hi Ava at Northwind'));
  assert.deepStrictEqual(a.unresolvedPlaceholders, ['unknown_thing']);
  assert.ok(['A', 'B'].includes(a.subjectVariant));
  assert.strictEqual(call('render_template', args).subjectVariant, a.subjectVariant);
});

test('check_email_compliance flags missing footer pieces, passes a complete draft', () => {
  const bad = call('check_email_compliance', { subject: 'GUARANTEED FREE MONEY!!!', body: 'Hi {{first_name}}, act now!' });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.issues.some(i => /postal address/.test(i)));
  assert.ok(bad.issues.some(i => /unsubscribe/.test(i)));
  assert.ok(bad.issues.some(i => /placeholders/.test(i)));
  const good = call('check_email_compliance', {
    subject: 'Quick question about after-hours visitors',
    body: 'Hi Ava, noticed Northwind has no instant support for after-hours visitors. We plug in a lightweight widget that captures those leads. Open to a 60-second walkthrough?',
    senderName: 'Daniel, DanielVerse',
    postalAddress: '1 Example Road, Taipei',
    unsubscribeUrl: 'https://example.com/unsubscribe',
  });
  assert.strictEqual(good.ok, true);
  assert.ok(good.suggestedFooter.includes('Unsubscribe:'));
  assert.ok(/never sends email/.test(good.disclaimer));
});

test('plan_warmup + classify_reply + campaign_analytics', () => {
  const w = call('plan_warmup', { targetDaily: 200 });
  assert.strictEqual(w.daysToTarget, 10);
  assert.strictEqual(w.schedule[0].maxSends, 20);
  assert.strictEqual(w.schedule[9].maxSends, 200);
  assert.strictEqual(call('classify_reply', { text: 'Please unsubscribe me' }).label, 'unsubscribe');
  assert.strictEqual(call('classify_reply', { text: 'Sounds good, let\'s talk Tuesday' }).label, 'interested');
  const batch = call('classify_reply', { texts: ['Out of office until Monday', 'No budget this year'] });
  assert.deepStrictEqual(batch.results.map(r => r.label), ['ooo', 'objection']);
  const events = [...Array(100).fill('sent'), ...Array(10).fill('reply'), ...Array(4).fill('interested'), ...Array(8).fill('bounce')];
  const a = call('campaign_analytics', { events });
  assert.strictEqual(a.replyRatePct, 10);
  assert.strictEqual(a.positiveRatePct, 4);
  assert.ok(a.warnings.some(x => /Bounce rate/.test(x)));
});

test('stdio protocol smoke: initialize + tools/list', async () => {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => lines.push(...d.split('\n').filter(Boolean)));
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  await new Promise(r => setTimeout(r, 800));
  proc.kill();
  const msgs = lines.map(l => JSON.parse(l));
  assert.strictEqual(msgs[0].result.serverInfo.name, 'b2b-outreach-mcp');
  assert.ok(/never sends email/.test(msgs[0].result.instructions));
  assert.strictEqual(msgs[1].result.tools.length, 6);
});
