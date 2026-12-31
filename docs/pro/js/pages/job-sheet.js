/**
 * job-sheet.js: the page behind a sub's job sheet link (docs/pro/job-sheet.html, 2026-12-29).
 *
 * No login. The token is the part of the address after the #, so it is in no server log and no referrer; this page
 * sends it only to /api/job-sheet (functions/sub-signoff.js) and never prints it. It shows the sheet as text, takes a
 * typed name, and sends back the hash the server gave for exactly that text. It keeps nothing on the phone.
 */
(function (root) {
  'use strict';
  const doc = root.document, $ = (id) => doc.getElementById(id);
  const token = (root.location.hash || '').slice(1);
  let sheet = null, busy = false;

  const put = (id, text) => { $(id).textContent = text || ''; $(id).hidden = !text; };
  const day = (ms, o) => new Date(ms).toLocaleString('en-US', Object.assign({ month: 'long', day: 'numeric', year: 'numeric' }, o));

  /** → { status, body }. status 0: no signal, or no answer in time. */
  async function post(body) {
    const ctl = new AbortController(), timer = root.setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await root.fetch('/api/job-sheet', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ token }, body)),
        signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    } catch (e) { return { status: 0, body: {} }; }
    finally { root.clearTimeout(timer); }
  }

  function done(signed) {
    $('jsForm').hidden = true;
    put('jsDone', 'Confirmed by ' + signed.name + ' on ' + day(signed.at, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) + '. You can close this page.');
  }

  async function open() {
    $('jsReload').hidden = true;
    put('jsMsg', 'Opening the link…');
    const r = await post({ action: 'open' });
    if (r.status !== 200) {
      const dead = r.status === 404 || r.status === 410;
      put('jsMsg', dead ? r.body.error : 'The page did not load. Check your signal and try again.');
      $('jsReload').hidden = dead;
      return;
    }
    sheet = r.body;
    put('jsCompany', sheet.company);
    put('jsFor', sheet.sub ? 'For ' + sheet.sub : '');
    put('jsMsg', '');
    put('jsSheet', sheet.sheet);
    put('jsFoot', 'This link works until ' + day(sheet.expiresAt) + '. Questions about the job? Call the office.');
    $('jsLine').textContent = sheet.line;
    if (sheet.signed) done(sheet.signed); else $('jsForm').hidden = false;
  }

  $('jsForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy || !sheet) return;
    busy = true; $('jsGo').disabled = true; put('jsErr', '');
    const r = await post({ action: 'confirm', name: $('jsName').value, textHash: sheet.textHash });
    busy = false; $('jsGo').disabled = false;
    if (r.status === 200) { done(r.body.signed); return; }
    const text = r.body.error || 'That did not go through. Check your signal and try again.';
    if (r.status === 404 || r.status === 410) { $('jsForm').hidden = true; put('jsDone', ''); put('jsMsg', text); root.scrollTo(0, 0); } else put('jsErr', text);
  });
  $('jsReload').addEventListener('click', open);
  root.addEventListener('hashchange', () => root.location.reload());
  open();
})(window);
