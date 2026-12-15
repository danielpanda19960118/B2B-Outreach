'use strict';
/**
 * Core logic for the B2B Outreach Engine MCP server.
 * Pure functions, zero dependencies, no network. Ported from the
 * B2B Outreach Engine product core (lead validation/dedupe/suppression,
 * template rendering + A/B variant, warmup ramp, compliance footer,
 * reply classification, campaign analytics).
 * Honest limits: this free server NEVER sends email. It only checks
 * and previews. Compliance checks are heuristics, not legal advice;
 * lawful basis, consent and sender reputation remain your job.
 */
const crypto = require('node:crypto');

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
const DISPOSABLE = new Set(['mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com']);
const ROLE_LOCAL = new Set(['info', 'sales', 'support', 'admin', 'hello', 'contact', 'noreply', 'no-reply']);
const SPAM_WORDS = ['free money', 'guaranteed', 'act now', 'limited time', 'risk-free', 'no obligation', 'winner', 'cash bonus', '100% free', 'buy now', 'click here', 'urgent'];

function validateLead(lead) {
  const email = String((lead && lead.email) || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, reason: 'invalid_email' };
  const [local, domain] = email.split('@');
  if (DISPOSABLE.has(domain)) return { ok: false, reason: 'disposable_domain' };
  if (ROLE_LOCAL.has(local)) return { ok: false, reason: 'role_address' };
  return { ok: true, reason: 'ok' };
}

function domainOf(email) {
  const e = String(email || '').trim().toLowerCase();
  return e.includes('@') ? e.split('@').pop() : '';
}

function importLeads(rows, suppression) {
  const sup = new Set((suppression || []).map(s => String(s).trim().toLowerCase()).filter(Boolean));
  const seen = new Set(), accepted = [], rejected = [];
  for (const row of rows || []) {
    const lead = {
      email: String(row.email || '').trim().toLowerCase(),
      first_name: String(row.first_name || row.firstName || '').trim(),
      company: String(row.company || row.company_name || '').trim(),
      website: String(row.website || '').trim(),
      title: String(row.title || '').trim(),
      industry: String(row.industry || '').trim(),
    };
    if (seen.has(lead.email)) { rejected.push({ email: lead.email, reason: 'duplicate' }); continue; }
    seen.add(lead.email);
    if (sup.has(lead.email) || sup.has(domainOf(lead.email))) { rejected.push({ email: lead.email, reason: 'suppressed' }); continue; }
    const v = validateLead(lead);
    if (!v.ok) { rejected.push({ email: lead.email, reason: v.reason }); continue; }
    accepted.push(lead);
  }
  return { accepted, rejected };
}

function render(template, lead, senderName, extra) {
  const values = {
    first_name: (lead && (lead.first_name || lead.firstName)) || 'there',
    company: (lead && lead.company) || 'your team',
    website: (lead && lead.website) || '',
    title: (lead && lead.title) || '',
    industry: (lead && lead.industry) || '',
    sender_name: senderName || '',
    ...(extra || {}),
  };
  const leftovers = [];
  const text = String(template || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key) => {
    if (key in values && values[key] !== '') return String(values[key]);
    if (!(key in values)) leftovers.push(key);
    return m;
  });
  return { text, unresolvedPlaceholders: [...new Set(leftovers)] };
}

/** Deterministic A/B subject variant, same rule as the product: sha256(email)[0] even -> A. */
function variantFor(email) {
  const digest = crypto.createHash('sha256').update(String(email || '').trim().toLowerCase()).digest();
  return digest[0] % 2 === 0 ? 'A' : 'B';
}

/** Conservative warmup ramp from the product: start 20/day, +20/day until target. */
function warmupLimit(day, targetDaily) {
  if (!Number.isFinite(day) || day < 1) throw new Error('day must be >= 1');
  return Math.min(targetDaily, 20 * day);
}

function warmupSchedule(targetDaily, maxDays) {
  const target = Math.max(1, Math.floor(Number(targetDaily) || 0));
  if (!target) throw new Error('targetDaily must be a positive number');
  const daysToTarget = Math.ceil(target / 20);
  const limit = Math.min(daysToTarget, maxDays || 60);
  const schedule = [];
  for (let d = 1; d <= limit; d++) schedule.push({ day: d, maxSends: warmupLimit(d, target) });
  return { targetDaily: target, daysToTarget, schedule, note: 'Conservative ramp: 20/day, +20/day. Warmup does not guarantee deliverability; authentication (SPF/DKIM/DMARC) and engagement still decide inbox placement.' };
}

function complianceFooter(senderName, postalAddress, unsubscribeUrl) {
  return `\n\n--\n${senderName}\n${postalAddress}\nDon't want emails like this? Unsubscribe: ${unsubscribeUrl}\nYou received this because your role may be relevant to our B2B offer.`;
}

function checkEmailCompliance(input) {
  const { subject = '', body = '', senderName = '', postalAddress = '', unsubscribeUrl = '' } = input || {};
  const issues = [], warnings = [];
  const full = `${subject}\n${body}`.toLowerCase();
  if (!String(subject).trim()) issues.push('Missing subject line.');
  if (String(subject).length > 78) warnings.push('Subject over 78 characters; it will truncate on mobile.');
  if (subject && subject === subject.toUpperCase() && /[A-Z]/.test(subject)) warnings.push('Subject is ALL CAPS; spam filters and humans both dislike that.');
  if ((String(subject).match(/!/g) || []).length > 1) warnings.push('Multiple exclamation marks in subject.');
  if (!String(senderName).trim()) issues.push('Missing sender identity (real name / company).');
  if (!String(postalAddress).trim()) issues.push('Missing postal address (required by CAN-SPAM and expected under GDPR/PECR practice).');
  const hasUnsub = /unsubscribe|opt[- ]?out/.test(full) || Boolean(String(unsubscribeUrl).trim());
  if (!hasUnsub) issues.push('No unsubscribe/opt-out mechanism in body and no unsubscribe URL supplied.');
  const placeholders = [...String(body).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map(m => m[1]);
  if (placeholders.length) issues.push(`Unresolved template placeholders: ${[...new Set(placeholders)].join(', ')}.`);
  const spammy = SPAM_WORDS.filter(w => full.includes(w));
  if (spammy.length) warnings.push(`Spam-trigger phrasing: ${spammy.join(', ')}.`);
  if (String(body).trim().length < 80) warnings.push('Body is very short; add a specific, relevant reason for writing.');
  if (/https?:\/\//.test(body) && (String(body).match(/https?:\/\//g) || []).length > 3) warnings.push('More than 3 links; keep cold outreach link-light.');
  return {
    ok: issues.length === 0,
    issues, warnings,
    suggestedFooter: senderName && postalAddress && unsubscribeUrl ? complianceFooter(senderName, postalAddress, unsubscribeUrl) : null,
    disclaimer: 'Heuristic check only, not legal advice. Confirm lawful basis/consent, suppression handling and local rules (GDPR/PECR, CAN-SPAM, CASL) before any send. This server never sends email.',
  };
}

const REPLY_RULES = [
  ['unsubscribe', ['unsubscribe', 'remove me', 'stop emailing', 'opt out', 'opt-out']],
  ['ooo', ['out of office', 'on leave', 'annual leave', 'return on', 'away from']],
  ['objection', ['not interested', 'already use', 'no budget', 'too expensive', 'not a priority', 'we have a tool']],
  ['interested', ['interested', 'book a call', 'send more', 'tell me more', 'sounds good', "let's talk", 'lets talk', 'schedule']],
];
const REPLY_NEXT_STEP = {
  unsubscribe: 'Suppress this address immediately and never contact again.',
  ooo: 'Note the return date if given; retry once after they are back.',
  objection: 'Log the objection reason; do not argue. Revisit only with a new, relevant trigger.',
  interested: 'Reply promptly with one clear next step (times or a short walkthrough).',
  other: 'Read manually; no rule matched confidently.',
};
function classifyReply(text) {
  const t = String(text || '').toLowerCase();
  for (const [label, needles] of REPLY_RULES) {
    const hit = needles.find(n => t.includes(n));
    if (hit) return { label, matched: hit, suggestedNextStep: REPLY_NEXT_STEP[label] };
  }
  return { label: 'other', matched: null, suggestedNextStep: REPLY_NEXT_STEP.other };
}

function analytics(events) {
  const counts = {};
  for (const e of events || []) counts[e] = (counts[e] || 0) + 1;
  const sent = counts.sent || 0;
  const rate = k => (sent ? Math.round(10000 * (counts[k] || 0) / sent) / 100 : 0);
  const warnings = [];
  if (sent && rate('bounce') > 5) warnings.push('Bounce rate over 5%: pause and clean the list before sending more.');
  if (sent && rate('unsubscribe') > 1) warnings.push('Unsubscribe rate over 1%: targeting or relevance problem.');
  return { counts, replyRatePct: rate('reply'), positiveRatePct: rate('interested'), bounceRatePct: rate('bounce'), unsubscribeRatePct: rate('unsubscribe'), warnings };
}

function parseCSV(csv) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = String(csv || '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

module.exports = { validateLead, importLeads, render, variantFor, warmupLimit, warmupSchedule, complianceFooter, checkEmailCompliance, classifyReply, analytics, parseCSV };
