/**
 * functions/rep-email-html.js: the layout of an email a rep sends from the CRM.
 *
 * A rep's message is plain text (the email box, a portal link, a follow-up, a
 * saved draft, a quote's covering note). It used to go out as one bare <p>:
 * small type, no company name, and a link the customer could not tap
 * (2026-12-26, J-056). This puts the same words, unchanged, in a phone-width
 * layout with the company's name and colors, and makes links, phone numbers and
 * email addresses tappable. A link on a line of its own becomes a button with
 * the address under it.
 *
 * The words are the rep's: nothing is added but the company name on top and a
 * button's label. Everything is escaped here; colors are checked hex values.
 * A designed HTML email (an invoice, a report) is not touched.
 */
'use strict';

const { NBD_OWNER_UID } = require('./tenant-ops-logic');
const { escapeHtml: esc } = require('./email-send-guard');

const NBD = Object.freeze({ name: 'No Big Deal Home Solutions', bar: '#1A3057', accent: '#BD5728' });
const NEUTRAL_BAR = '#1F2937';

function hex(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v || '').trim());
  if (!m) return '';
  const h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  return '#' + h.toUpperCase();
}
/** Black or white, whichever reads better on `bg` (WCAG relative luminance). */
function textOn(bg) {
  const c = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#FFFFFF' : '#14181F';
}

/** The company's name and colors. Never NBD's for another company. */
function brandOf(tenantKey, profile) {
  if (String(tenantKey || '') === NBD_OWNER_UID) return NBD;
  const p = profile || {};
  const b = p.brand && typeof p.brand === 'object' ? p.brand : {};
  const c = b.colors && typeof b.colors === 'object' ? b.colors : {};
  const bar = hex(c.charcoal) || hex(c.primary) || NEUTRAL_BAR;
  return { name: String(b.displayName || b.legalName || p.businessName || '').trim().slice(0, 120), bar, accent: hex(c.accent) || bar };
}
/** A profile we cannot read never stops an email: it goes out without a name on top. */
async function brandFor(db, tenantKey) {
  if (!tenantKey || String(tenantKey) === NBD_OWNER_UID) return brandOf(tenantKey, null);
  try {
    const snap = await db.doc('companyProfile/' + tenantKey).get();
    return brandOf(tenantKey, snap.exists ? snap.data() : null);
  } catch (_) { return brandOf(tenantKey, null); }
}

/**
 * The review, win-back and reminder screens send their plain message already
 * wrapped as '<p>line<br>line</p>'. That is still a plain message: give back the
 * text. null = real HTML, leave it alone.
 */
function textFromHtml(html) {
  const m = /^\s*<p>((?:[^<]|<br\s*\/?>)*)<\/p>\s*$/i.exec(String(html == null ? '' : html));
  if (!m) return null;
  return m[1].replace(/<br\s*\/?>/gi, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;
function splitUrl(raw) {
  // A sentence's own full stop or closing bracket is not part of the address.
  const url = raw.replace(/[.,;:!?]+$/, '').replace(/\)$/, (x) => ((raw.match(/\(/g) || []).length ? x : ''));
  return [url, raw.slice(url.length)];
}
function labelFor(url) {
  if (/\/\/buy\.stripe\.com|\/pay\b/i.test(url)) return 'Pay online';
  if (/\/\/(g\.page|search\.google|maps\.app)|review/i.test(url)) return 'Leave a Google review';
  if (/\/sign\b/i.test(url)) return 'Review and sign';
  if (/portal/i.test(url)) return 'Open your project page';
  if (/estimate|quote|\/deal/i.test(url)) return 'View your quote';
  return 'Open the link';
}
const LINK = 'color:#1A4E8A;text-decoration:underline;overflow-wrap:anywhere;';
function inline(text) {
  return String(text).split(/(https?:\/\/[^\s<>"']+)/i).map((part, i) => {
    if (i % 2) {
      const [url, rest] = splitUrl(part);
      return '<a href="' + esc(url) + '" style="' + LINK + '">' + esc(url) + '</a>' + esc(rest);
    }
    return esc(part)
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, (e) => '<a href="mailto:' + e + '" style="' + LINK + '">' + e + '</a>')
      .replace(/(^|[^\d-])(\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4})(?![\d-])/g, (all, before, n) =>
        before + '<a href="tel:+1' + n.replace(/\D/g, '') + '" style="' + LINK + 'white-space:nowrap;">' + n + '</a>');
  }).join('');
}
function button(raw, brand) {
  const [url] = splitUrl(raw);
  return '<p style="margin:20px 0;"><a href="' + esc(url) + '" style="display:inline-block;background:' + brand.accent + ';color:' + textOn(brand.accent)
    + ';font-size:16px;font-weight:bold;line-height:20px;text-decoration:none;padding:14px 24px;border-radius:6px;">' + labelFor(url) + '</a>'
    + '<br><a href="' + esc(url) + '" style="display:inline-block;margin-top:8px;font-size:12px;line-height:16px;color:#5B6470;word-break:break-all;">' + esc(url) + '</a></p>';
}

/** The whole email. `text` is what the rep wrote. */
function render(text, brand) {
  const b = brand || brandOf('', null);
  const blocks = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/);
  const body = blocks.map((block) => {
    const out = []; let lines = [];
    const flush = () => { if (lines.length) out.push('<p style="margin:0 0 16px;">' + lines.map(inline).join('<br>') + '</p>'); lines = []; };
    block.split('\n').forEach((line) => {
      const t = line.trim();
      if (URL_RE.test(t) && !/\s/.test(t) && /^https?:/i.test(t)) { flush(); out.push(button(t, b)); } else lines.push(line);
    });
    flush();
    return out.join('');
  }).join('');
  const head = b.name
    ? '<tr><td style="background:' + b.bar + ';border-bottom:4px solid ' + b.accent + ';padding:18px 24px;color:' + textOn(b.bar)
      + ';font-size:18px;font-weight:bold;line-height:24px;">' + esc(b.name) + '</td></tr>'
    : '';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + '<body style="margin:0;padding:0;background:#F3F4F6;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F3F4F6;"><tr><td align="center" style="padding:16px 8px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#FFFFFF;font-family:Lato,Helvetica,Arial,sans-serif;">'
    + head
    + '<tr><td style="padding:24px 24px 8px;color:#14181F;font-size:16px;line-height:24px;text-align:left;">' + body + '</td></tr>'
    + '</table></td></tr></table></body></html>';
}

module.exports = { render, brandOf, brandFor, textFromHtml, labelFor, textOn };
