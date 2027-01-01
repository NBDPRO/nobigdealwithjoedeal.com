/**
 * sign-packet-page.js: the signing page when its link holds several papers (ADD-05, 2026-12-29).
 *
 * sign-page.js loads this only on ?packet= and stays in charge of each paper: it shows one whole, takes its signature and
 * sends it, exactly as on a link to that one paper. This file shows the list between them. Each paper is signed on its
 * own: nothing here signs, and no signature is carried from one paper to the next. The "agree to sign electronically"
 * box (when the server asks for it) stays as the signer left it, in sight above Submit on every paper of the sitting.
 *
 * NBDSignPacketPage.start({ packet, post, msg, closedMsg, bar, hide, open }) → { after(response) }
 */
(function () {
  'use strict';

  var WORDS = { signed: 'Signed', unsaved: 'We received your signature. Your contractor will contact you to confirm.', closed: 'Not available' };

  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function start(o) {
    var css = node('link');
    css.rel = 'stylesheet'; css.href = 'css/sign-packet.css?v=1';
    document.head.appendChild(css);

    var stage = document.querySelector('.sp-stage'), frame = document.getElementById('spFrame');
    var panel = node('div', 'spk');
    panel.hidden = true;
    stage.appendChild(panel);
    var list = node('button', 'as-btn spk-all', 'All papers');
    list.type = 'button';
    list.hidden = true;
    document.querySelector('.sp-bar').appendChild(list);
    list.addEventListener('click', refresh);

    var signedHere = 0, next = null, portalUrl = null, busy = false;

    function brand(d) {
      var el = document.getElementById('spBrand');
      if (!el) return;
      if (d.companyName) el.textContent = d.companyName;
      // No name set by the company: show none, never another company's.
      if (d.senderName === '' && !d.companyName) { el.textContent = ''; el.hidden = true; }
      el.style.visibility = '';
      document.title = 'Review & Sign' + (el.textContent ? ' · ' + el.textContent : '');
    }

    async function read(p, total) {
      if (busy) return;
      busy = true;
      panel.hidden = true;
      list.hidden = true;
      // The way back shows once the paper does, or when it could not be shown.
      frame.addEventListener('load', function () { list.hidden = false; }, { once: true });
      await o.open(p.token);
      if (o.bar && frame.style.display !== 'none') o.bar.textContent = '· ' + p.name + ' (' + p.n + ' of ' + total + ')';
      if (frame.style.display === 'none') list.hidden = false;
      busy = false;
    }

    function show(d) {
      brand(d);
      var papers = d.papers, left = papers.filter(function (p) { return p.state === 'open'; });
      var first = left.filter(function (p) { return p.required; })[0];
      if (o.bar) o.bar.textContent = '';
      panel.replaceChildren();
      var card = node('div', 'spk-card');
      var title = node('h2', '', first ? papers.length + ' papers to sign' : 'Every required paper is signed');
      title.setAttribute('tabindex', '-1');
      card.appendChild(title);
      card.appendChild(node('p', '', first ? 'Read and sign each one. Each signature is for that paper only.' : 'You can close this page. A paper marked optional can still be signed below.'));
      var ol = node('ol', 'spk-list');
      papers.forEach(function (p) {
        var li = node('li', 'spk-item'), text = node('div', 'spk-text');
        text.appendChild(node('div', 'spk-name', p.n + '. ' + p.name));
        text.appendChild(node('div', 'spk-state', p.state === 'open' ? (p.required ? 'Not signed yet' : 'Optional, not signed') : WORDS[p.state] || ''));
        li.appendChild(text);
        if (p.state === 'open') {
          var b = node('button', 'as-btn spk-open' + (p === (first || left[0]) ? ' as-main' : ''), 'Read and sign');
          b.type = 'button';
          b.setAttribute('aria-label', 'Read and sign: ' + p.name);
          b.addEventListener('click', function () { read(p, papers.length); });
          li.appendChild(b);
        }
        ol.appendChild(li);
      });
      card.appendChild(ol);
      panel.appendChild(card);
      panel.hidden = false;
      title.focus({ preventScroll: true });
    }

    function finished() {
      o.msg('🎉', 'All done — thank you!', 'Your signatures have been recorded and sent to your rep. You can close this page.');
      if (window.NBDAfterSigning) {
        var m = document.getElementById('spMsg');
        window.NBDAfterSigning.show({ panel: m, card: m.querySelector('.card'), title: document.getElementById('spMsgTitle'), next: next, portalUrl: portalUrl });
      }
    }

    async function refresh() {
      o.hide();
      list.hidden = true;
      panel.hidden = true;
      o.msg('<span class="spin"></span>', 'Loading your papers…', 'One moment.');
      var r;
      try { r = await o.post('getSignPacket', { packet: o.packet }); }
      catch (e) { o.msg('📡', 'Connection problem', 'Could not reach the server. Check your connection and reload.'); return; }
      if (r.ok) { document.getElementById('spMsg').style.display = 'none'; show(r.data); return; }
      if (r.status === 410 && r.data.reason === 'signed' && signedHere) finished();
      else if (r.status === 410) o.closedMsg(r.data);
      else if (r.status === 404 || r.status === 400) o.msg('🔗', 'Invalid link', 'This signing link is not valid.');
      else if (r.status === 429) o.msg('⏳', 'Too many tries', 'Please wait a minute and reload.');
      else o.msg('⚠️', 'Could not load', r.data.error || 'Something went wrong. Try again shortly.');
    }

    refresh();
    return {
      /** One paper was answered by the server: signed, or its link is closed. The list says what is left. */
      after: function (r) {
        if (r.ok && r.data.ok) {
          signedHere++;
          // The contract is the paper with next steps; a later paper without any does not wipe them.
          if (Array.isArray(r.data.next) && r.data.next.length) next = r.data.next;
          if (r.data.portalUrl) portalUrl = r.data.portalUrl;
        }
        return refresh();
      },
    };
  }

  window.NBDSignPacketPage = { start: start };
})();
