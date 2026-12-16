/**
 * NBD Pro — Rep-side Roof Report generator
 *
 * property-intel already computes a 0-100 Roof Score + recommended action
 * from public records (roof age, material, year built). This turns that into
 * a branded, homeowner-facing "Your Roof Health Report" that a rep shares via
 * the SAME reports/{id} + createReportShareToken / getSharedReport pipeline
 * inspection-report-engine uses — no new Cloud Function. (Distinct from the
 * already-live PUBLIC roof-score.html lead magnet: this is the rep's
 * credibility artifact for a specific address.)
 *
 * buildRoofReportHtml() is a PURE function (dual browser/node export) so the
 * copy, the score→advisory mapping, the homeowner-safe framing, and — most
 * importantly — the escaping of attacker/record-sourced fields are unit-tested.
 *
 * HOMEOWNER-SAFE by design: shows score / age / an ADVISORY action + an
 * inspection CTA. NEVER the rep's internal project-value estimate, the owner's
 * market value, cost/margin, or a damage "guarantee" — it's an inspection
 * prompt, not a condition verdict.
 */
(function (root) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // Only allow http(s) urls through to href/src — never javascript:/data:.
  function safeUrl(u) {
    var s = String(u == null ? '' : u).trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  // Score → homeowner-safe narrative. Advisory only — no "damaged"/"failing"
  // verdicts, since this is derived from public records, not an inspection.
  function scoreNarrative(score, roofAge) {
    var s = Number(score);
    var age = (roofAge != null && Number.isFinite(Number(roofAge))) ? Number(roofAge) : null;
    var band, headline, body, color;
    if (s <= 30) {
      band = 'Inspection strongly recommended'; color = '#e05a4d';
      headline = 'Your roof may be near the end of its service life';
      body = 'Public records suggest your roof is older and could be showing wear. A free professional inspection is the best way to know for sure — and to document any storm damage before it worsens.';
    } else if (s <= 60) {
      band = 'Worth a closer look'; color = '#e08a3c';
      headline = 'Your roof is at an age where issues commonly appear';
      body = 'Roofs in this range often have wear that isn\'t visible from the ground. A quick inspection can catch small problems early — and confirm whether recent storms left any damage.';
    } else if (s <= 80) {
      band = 'Good shape — keep an eye on it'; color = '#c8a000';
      headline = 'Your roof looks to be in reasonable condition';
      body = 'No obvious age concerns from the records we reviewed. A periodic inspection after major storms is still smart to protect your investment.';
    } else {
      band = 'Looking healthy'; color = '#2ecc8a';
      headline = 'Your roof appears to be in good shape';
      body = 'Nothing in the public records raises a concern. It\'s still worth a post-storm check now and then.';
    }
    if (age != null) body += ' Estimated roof age: about ' + esc(String(age)) + ' year' + (age === 1 ? '' : 's') + '.';
    return { band: band, headline: headline, body: body, color: color };
  }

  /**
   * Build a self-contained, inline-styled HTML report page.
   * @param intel  property-intel object (roofScore, roofAge, address, yearBuilt, roofMaterial…).
   * @param brand  { name, logoUrl, accent, repName, repPhone } — tenant white-label.
   * @param opts   { dateStr } (pass in; Date.now is avoided so callers control it).
   */
  function buildRoofReportHtml(intel, brand, opts) {
    intel = intel || {}; brand = brand || {}; opts = opts || {};
    var score = Math.max(0, Math.min(100, Number(intel.roofScore) || 0));
    var n = scoreNarrative(score, intel.roofAge);
    var brandName = esc(brand.name || 'Your Roofing Team');
    var accent = /^#[0-9a-fA-F]{3,8}$/.test(String(brand.accent || '')) ? brand.accent : '#BD5728';
    var logo = safeUrl(brand.logoUrl);
    var address = esc(intel.address || intel.propertyAddress || 'Your Home');
    var dateStr = esc(opts.dateStr || '');
    var repName = esc(brand.repName || '');
    var repPhone = esc(brand.repPhone || '');
    var phoneDigits = String(brand.repPhone || '').replace(/\D/g, '');

    var facts = [];
    if (intel.yearBuilt) facts.push(['Year Built', esc(intel.yearBuilt)]);
    if (intel.roofMaterial) facts.push(['Roof Material', esc(intel.roofMaterial)]);
    if (intel.roofAge != null) facts.push(['Est. Roof Age', esc(String(intel.roofAge)) + ' yrs']);
    var factsHtml = facts.length
      ? '<div style="display:flex;gap:10px;flex-wrap:wrap;margin:18px 0;">' + facts.map(function (f) {
          return '<div style="flex:1;min-width:120px;background:#f4f5f7;border-radius:10px;padding:12px 14px;">' +
            '<div style="font-size:20px;font-weight:800;color:#1a1a1a;">' + f[1] + '</div>' +
            '<div style="font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.05em;margin-top:2px;">' + f[0] + '</div></div>';
        }).join('') + '</div>'
      : '';

    return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Roof Health Report — ' + address + '</title></head>' +
      '<body style="margin:0;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#eef0f3;color:#1a1a1a;">' +
      '<div style="max-width:640px;margin:0 auto;background:#fff;">' +
        '<div style="background:' + esc(accent) + ';padding:22px 24px;color:#fff;display:flex;align-items:center;gap:12px;">' +
          (logo ? '<img src="' + esc(logo) + '" alt="' + brandName + '" style="height:38px;width:auto;border-radius:6px;background:#fff;padding:3px;">' : '') +
          '<div><div style="font-size:12px;opacity:.85;letter-spacing:.08em;text-transform:uppercase;">Roof Health Report</div>' +
          '<div style="font-size:19px;font-weight:800;">' + brandName + '</div></div></div>' +
        '<div style="padding:24px;">' +
          '<div style="font-size:13px;color:#6b7280;">Prepared for</div>' +
          '<div style="font-size:20px;font-weight:800;margin-bottom:2px;">' + address + '</div>' +
          (dateStr ? '<div style="font-size:12px;color:#9ca3af;">' + dateStr + '</div>' : '') +
          '<div style="display:flex;align-items:center;gap:18px;margin:22px 0;padding:18px;background:#f9fafb;border-radius:14px;">' +
            '<div style="text-align:center;flex-shrink:0;">' +
              '<div style="font-size:46px;font-weight:900;line-height:1;color:' + n.color + ';">' + score + '</div>' +
              '<div style="font-size:11px;color:#9ca3af;">out of 100</div></div>' +
            '<div><div style="display:inline-block;background:' + n.color + ';color:#fff;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;text-transform:uppercase;letter-spacing:.04em;">' + esc(n.band) + '</div>' +
              '<div style="font-size:16px;font-weight:700;margin-top:8px;">' + esc(n.headline) + '</div></div></div>' +
          '<p style="font-size:14px;line-height:1.6;color:#374151;">' + esc(n.body) + '</p>' +
          factsHtml +
          '<a href="' + (phoneDigits ? 'tel:' + phoneDigits : '#') + '" style="display:block;text-align:center;background:' + esc(accent) + ';color:#fff;text-decoration:none;font-weight:800;padding:15px;border-radius:12px;font-size:16px;margin-top:8px;">📅 Schedule a Free Roof Inspection</a>' +
          (repName || repPhone ? '<div style="text-align:center;font-size:13px;color:#6b7280;margin-top:12px;">' + repName + (repName && repPhone ? ' · ' : '') + repPhone + '</div>' : '') +
          '<p style="font-size:11px;color:#9ca3af;line-height:1.5;margin-top:22px;border-top:1px solid #e5e7eb;padding-top:14px;">This report is an estimate generated from publicly available property records and is not a substitute for a professional on-site inspection. Roof condition can only be confirmed by a qualified inspector.</p>' +
        '</div></div></body></html>';
  }

  // ───────────────────────────────────────────────────────────────────────
  // Roof Health Report FROM THE JOB'S OWN PHOTOS (2026-12-16, J-024).
  //
  // The report above is built from public records. This one is built from the
  // photos on the job: a one-page condition summary (what was photographed,
  // what was noted, the recommended next step), then every photo with its
  // number, its date and its caption. Same homeowner-safe rules:
  //   - every field escaped; only http(s) image sources;
  //   - no price, cost or margin anywhere — the builder reads no money field,
  //     and a caption sentence that carries a dollar figure or price/cost/
  //     margin words is dropped;
  //   - customer wording: "inspection"/"assessment" (and their forms) in a
  //     caption or rep note become "roof check"/"review" wording;
  //   - AI captions pass the shared claim-wording filter, and are left out
  //     when the filter is missing (fail closed, same as photo-report.js);
  //   - a photo's date is its stored taken time, else its upload time, else
  //     "date not recorded" — never an invented one;
  //   - "On-site" prints only when photo-engine marked the capture on-site;
  //     coordinates are never printed, and there is no scale data to print.
  // The rep's save and share go through the SAME reports/{id} +
  // createReportShareToken pipeline as the public-records report.
  // ───────────────────────────────────────────────────────────────────────

  var CUSTOMER_WORD_SWAPS = [
    [/\ban inspection\b/gi, 'a roof check'],
    [/\ban inspector\b/gi, 'a roofer'],
    [/\ban assessment\b/gi, 'a review'],
    [/\broof inspections\b/gi, 'roof checks'],
    [/\broof inspection\b/gi, 'roof check'],
    [/\binspections\b/gi, 'roof checks'],
    [/\binspection\b/gi, 'roof check'],
    [/\binspected\b/gi, 'checked'],
    [/\binspecting\b/gi, 'checking'],
    [/\binspectors\b/gi, 'roofers'],
    [/\binspector\b/gi, 'roofer'],
    [/\binspect\b/gi, 'check'],
    [/\bassessments\b/gi, 'reviews'],
    [/\bassessment\b/gi, 'review'],
    [/\bassessed\b/gi, 'reviewed'],
    [/\bassessing\b/gi, 'reviewing'],
    [/\bassess\b/gi, 'review']
  ];
  // Swap the banned customer words; keep a leading capital where there was one.
  function customerWords(s) {
    var out = String(s == null ? '' : s);
    CUSTOMER_WORD_SWAPS.forEach(function (pair) {
      out = out.replace(pair[0], function (m) {
        var rep = pair[1];
        return (m.charAt(0) === m.charAt(0).toUpperCase()) ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep;
      });
    });
    return out;
  }
  var MONEY_RE = /\$\s?\d|\d\s?(?:dollars|usd)\b|\b(?:price|prices|pricing|priced|cost|costs|costing|margin|margins|profit|quote|quoted|estimate|estimated)\b/i;
  // Drop any sentence that carries money wording; return the rest.
  function dropMoneySentences(s) {
    var t = String(s == null ? '' : s).trim();
    if (!t || !MONEY_RE.test(t)) return t;
    var parts = t.match(/[^.!?]+[.!?]*/g) || [t];
    return parts.filter(function (p) { return !MONEY_RE.test(p); }).join(' ').replace(/\s+/g, ' ').trim();
  }
  // Rep/AI text → what may print on the homeowner's report.
  function customerText(s) { return customerWords(dropMoneySentences(s)).replace(/\s+/g, ' ').trim(); }

  // Epoch ms from any of the shapes /photos timestamps arrive in, or 0.
  function tsMs(v) {
    if (v == null || v === '') return 0;
    var ms = 0;
    if (typeof v === 'number') ms = v;
    else if (typeof v.toMillis === 'function') ms = v.toMillis();
    else if (typeof v.seconds === 'number') ms = v.seconds * 1000;
    else if (typeof v.getTime === 'function') ms = v.getTime();
    else if (typeof v === 'string') ms = Date.parse(v);
    return (typeof ms === 'number' && isFinite(ms) && ms > 0) ? ms : 0;
  }
  function fmtDay(ms, tz) {
    var o = { month: 'short', day: 'numeric', year: 'numeric' };
    if (tz) o.timeZone = tz;
    try { return new Date(ms).toLocaleDateString('en-US', o); } catch (_) {
      delete o.timeZone; return new Date(ms).toLocaleDateString('en-US', o);
    }
  }
  /**
   * The date a photo carries on the report. Taken time first (EXIF, then the
   * capture time photo-engine pinned), then the upload/write time, labelled as
   * such. Nothing stored → "date not recorded".
   */
  function photoDate(p, tz) {
    p = p || {};
    var taken = tsMs(p.exif && p.exif.takenAt) || tsMs(p.takenAt) || tsMs(p.capturedAt);
    if (taken) return { kind: 'taken', ms: taken, label: 'Taken ' + fmtDay(taken, tz) };
    var up = tsMs(p.uploadedAt) || tsMs(p.createdAt) || tsMs(p.date);
    if (up) return { kind: 'uploaded', ms: up, label: 'Uploaded ' + fmtDay(up, tz) };
    return { kind: '', ms: 0, label: 'date not recorded' };
  }

  var SEVERITIES = { minor: 1, moderate: 2, severe: 3 };
  function damageLabel(v) {
    var raw = String(v == null ? '' : v).trim();
    if (!raw) return '';
    var D = root && root.NBD_PHOTO_DAMAGE;
    if (D && typeof D.label === 'function') { try { var l = D.label(raw); if (l) return String(l); } catch (_) { /* fall through */ } }
    var h = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    return h.charAt(0).toUpperCase() + h.slice(1);
  }
  function cleanerFrom(opts) {
    if (opts && typeof opts.cleanText === 'function') return opts.cleanText;
    var CW = root && root.NBDClaimWording;
    return (CW && typeof CW.cleanText === 'function') ? function (s) { return CW.cleanText(s); } : null;
  }

  /**
   * One CRM /photos doc → the shape the report prints. Pure.
   * Caption order is the homeowner order photo-report.js uses: the homeowner
   * caption, the rep's description, caption, then the AI caption.
   */
  function toRoofPhoto(p, opts) {
    p = p || {}; opts = opts || {};
    var clean = cleanerFrom(opts);
    var urls = p.urls || {};
    var url = safeUrl(urls.full) || safeUrl(urls.med) || safeUrl(p.url);
    var ai = clean ? ((p.aiSuggestion && p.aiSuggestion.caption) || '') : '';
    var cap = p.homeownerCaption || p.description || p.caption || ai || '';
    if (clean && cap) cap = clean(String(cap)) || '';
    var sev = String(p.severity || (p.aiSuggestion && p.aiSuggestion.severity) || '').toLowerCase();
    return {
      id: p.id || '',
      url: url,
      caption: customerText(cap),
      area: customerText(p.location || (p.inferredLocation && p.inferredLocation.label) || ''),
      damage: customerText(damageLabel(p.damageType || (p.aiSuggestion && p.aiSuggestion.damageType) || '')),
      severity: SEVERITIES[sev] ? sev : '',
      onSite: p.onSite === true,
      date: photoDate(p, opts.timeZone)
    };
  }

  /**
   * Which of a job's photos go on the report, in what order. Pure.
   * Homeowner curation: when the rep marked ANY photo "shared with homeowner",
   * only those print (the homeowner-report rule in photo-report.js). Photos
   * with no usable image are left out. Order: the rep's gallery order, then
   * oldest first.
   */
  function selectReportPhotos(raw) {
    var list = (Array.isArray(raw) ? raw : []).filter(function (p) {
      var u = (p && p.urls) || {};
      return !!(p && (safeUrl(u.full) || safeUrl(u.med) || safeUrl(p.url)));
    });
    if (list.some(function (p) { return p.sharedWithHomeowner === true; })) {
      list = list.filter(function (p) { return p.sharedWithHomeowner === true; });
    }
    var when = function (p) { var d = photoDate(p); return d.ms || Number.MAX_SAFE_INTEGER; };
    return list.slice().sort(function (a, b) {
      var ao = typeof a.order === 'number' ? a.order : null;
      var bo = typeof b.order === 'number' ? b.order : null;
      if (ao !== null && bo !== null) return ao - bo;
      if (ao !== null) return -1;
      if (bo !== null) return 1;
      return when(a) - when(b);
    });
  }

  /**
   * The condition summary, from mapped photos. Pure. Counts severities, groups
   * what was noted by kind, lists the areas photographed and the date range.
   */
  function photoConditionSummary(photos) {
    photos = Array.isArray(photos) ? photos : [];
    var counts = { minor: 0, moderate: 0, severe: 0 };
    var areas = [], seenArea = {};
    var groups = {}, order = [];
    var dated = [], undated = 0;
    photos.forEach(function (p) {
      if (p.severity) counts[p.severity]++;
      if (p.area && !seenArea[p.area.toLowerCase()]) { seenArea[p.area.toLowerCase()] = 1; areas.push(p.area); }
      if (p.date && p.date.ms) dated.push(p.date.ms); else undated++;
      if (p.damage || p.severity) {
        var key = p.damage || 'Item noted';
        if (!groups[key]) { groups[key] = { label: key, count: 0, areas: [], worst: 0 }; order.push(key); }
        var g = groups[key];
        g.count++;
        if (p.area && g.areas.indexOf(p.area) < 0) g.areas.push(p.area);
        g.worst = Math.max(g.worst, SEVERITIES[p.severity] || 1);
      }
    });
    var findings = order.map(function (k) { return groups[k]; })
      .sort(function (a, b) { return b.worst - a.worst || b.count - a.count; });
    var level = counts.severe ? 'severe' : counts.moderate ? 'moderate' : (counts.minor || findings.length) ? 'minor' : 'none';
    dated.sort(function (a, b) { return a - b; });
    return {
      total: photos.length,
      counts: counts,
      level: level,
      areas: areas,
      findings: findings,
      firstMs: dated.length ? dated[0] : 0,
      lastMs: dated.length ? dated[dated.length - 1] : 0,
      undated: undated
    };
  }

  var CONDITION = {
    severe:   { band: 'Needs attention soon', color: '#e05a4d', headline: 'The photos show problem areas that should be fixed soon.' },
    moderate: { band: 'Repairs recommended', color: '#e08a3c', headline: 'The photos show areas that need repair.' },
    minor:    { band: 'Some wear noted', color: '#c8a000', headline: 'The photos show some wear to keep an eye on.' },
    none:     { band: 'No problems flagged', color: '#2ecc8a', headline: 'Nothing in these photos was flagged as a problem.' }
  };
  var NEXT_STEP = {
    severe: 'Set up a repair visit soon so the areas shown can be fixed before they get worse.',
    moderate: 'Plan repairs for the areas shown. We can go over the options with you in person.',
    minor: 'Nothing urgent. Keep an eye on the areas shown and have the roof checked again after the next major storm.',
    none: 'No work needed right now. A roof check after major storms is still a good habit.'
  };
  function conditionBand(level) { return CONDITION[level] || CONDITION.none; }
  // The rep's own next step wins; otherwise the standard line for the level.
  function recommendedNextStep(summary, repText) {
    var own = customerText(repText || '');
    if (own) return own;
    return NEXT_STEP[(summary && summary.level) || 'none'] || NEXT_STEP.none;
  }
  // http(s) for a remote logo; an inlined raster data: URI for the tenant's own.
  function safeImgSrc(u) {
    var s = String(u == null ? '' : u).trim();
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
    return safeUrl(s);
  }
  function hexOr(v, dflt) { return /^#[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? String(v) : dflt; }

  /**
   * Build the photo-based Roof Health Report page. PURE (no DOM, no Date.now).
   * @param job     { address } — the job's property address only.
   * @param photos  raw CRM /photos docs (selectReportPhotos + toRoofPhoto run here).
   * @param brand   { name, logoUrl, accent, navy, phone, email } — tenant brand.
   * @param opts    { dateStr, timeZone, summary, nextStep, cleanText }.
   */
  function buildRoofHealthPhotoReportHtml(job, photos, brand, opts) {
    job = job || {}; brand = brand || {}; opts = opts || {};
    var mapped = selectReportPhotos(photos).map(function (p) { return toRoofPhoto(p, opts); });
    var sum = photoConditionSummary(mapped);
    var cond = conditionBand(sum.level);
    var next = recommendedNextStep(sum, opts.nextStep);
    var repSummary = customerText(opts.summary || '');
    var accent = esc(hexOr(brand.accent, '#BD5728'));
    var navy = esc(hexOr(brand.navy, '#1A3057'));
    var brandName = esc(brand.name || 'Your Roofing Team');
    var logo = safeImgSrc(brand.logoUrl);
    var address = esc(job.address || 'Your Home');
    var dateStr = esc(opts.dateStr || '');
    var phone = esc(brand.phone || '');
    var email = esc(brand.email || '');
    var tz = opts.timeZone;

    var range = '';
    if (sum.firstMs) {
      var a = fmtDay(sum.firstMs, tz), b = fmtDay(sum.lastMs, tz);
      range = (a === b) ? a : a + ' to ' + b;
    }
    var photoLine = sum.total + ' photo' + (sum.total === 1 ? '' : 's') +
      (range ? ', dated ' + range : '') +
      (sum.undated ? (sum.firstMs ? ' (' + sum.undated + ' with no date recorded)' : ', date not recorded') : '');

    var areasHtml = sum.areas.length
      ? '<p class="rh-p"><strong>Areas photographed:</strong> ' + esc(sum.areas.slice(0, 8).join(', ')) +
        (sum.areas.length > 8 ? ' and ' + (sum.areas.length - 8) + ' more' : '') + '</p>'
      : '';
    var findingsHtml = sum.findings.length
      ? '<ul class="rh-list">' + sum.findings.slice(0, 8).map(function (f) {
          return '<li><strong>' + esc(f.label) + '</strong>: ' + f.count + ' photo' + (f.count === 1 ? '' : 's') +
            (f.areas.length ? ' (' + esc(f.areas.slice(0, 4).join(', ')) + ')' : '') + '</li>';
        }).join('') + '</ul>'
      : '<p class="rh-p">No problems were flagged on these photos.</p>';

    var figures = mapped.map(function (p, i) {
      var meta = 'Photo ' + (i + 1) + ' · ' + esc(p.date.label) + (p.onSite ? ' · On-site' : '');
      var tags = [];
      if (p.area) tags.push(esc(p.area));
      if (p.damage) tags.push(esc(p.damage));
      if (p.severity) tags.push(esc(p.severity.charAt(0).toUpperCase() + p.severity.slice(1)));
      return '<figure class="rh-fig">' +
        '<img src="' + esc(p.url) + '" alt="Photo ' + (i + 1) + '">' +
        '<figcaption><div class="rh-meta">' + meta + '</div>' +
          (tags.length ? '<div class="rh-tags">' + tags.join(' · ') + '</div>' : '') +
          (p.caption ? '<div class="rh-cap">' + esc(p.caption) + '</div>' : '') +
        '</figcaption></figure>';
    }).join('');

    var contact = (phone || email)
      ? '<p class="rh-p">Questions about this report? ' + (phone ? 'Call ' + phone : '') +
        (phone && email ? ' or email ' : (email ? 'Email ' : '')) + email + '.</p>'
      : '';

    return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Roof Health Report — ' + address + '</title>' +
      '<style>' +
        'body{margin:0;background:#F6F7F8;color:#14181F;font-family:Lato,"Helvetica Neue",Helvetica,Arial,sans-serif;}' +
        '.rh-wrap{max-width:760px;margin:0 auto;background:#fff;}' +
        '.rh-page{padding:24px 28px;}' +
        '.rh-h{font-family:Montserrat,"Helvetica Neue",Helvetica,Arial,sans-serif;}' +
        '.rh-p{font-size:14px;line-height:1.55;margin:10px 0;}' +
        '.rh-list{font-size:14px;line-height:1.6;margin:8px 0 8px 18px;padding:0;}' +
        '.rh-box{border:1px solid #DFE2E7;border-radius:8px;padding:14px 16px;margin:16px 0;}' +
        '.rh-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}' +
        '.rh-fig{margin:0;border:1px solid #DFE2E7;border-radius:8px;overflow:hidden;break-inside:avoid;page-break-inside:avoid;}' +
        '.rh-fig img{display:block;width:100%;height:auto;max-height:340px;object-fit:cover;background:#F6F7F8;}' +
        '.rh-fig figcaption{padding:8px 10px;}' +
        '.rh-meta{font-size:12px;font-weight:700;color:#14181F;}' +
        '.rh-tags{font-size:12px;color:#4C4C4D;margin-top:2px;}' +
        '.rh-cap{font-size:13px;line-height:1.45;margin-top:4px;}' +
        '.rh-small{font-size:11px;color:#4C4C4D;line-height:1.5;border-top:1px solid #DFE2E7;padding-top:12px;margin-top:18px;}' +
        '.rh-top{background:' + navy + ';padding:20px 28px;color:#fff;display:flex;align-items:center;gap:12px;}' +
        '.rh-logo{height:38px;width:auto;border-radius:6px;background:#fff;padding:3px;}' +
        '.rh-eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:' + accent + ';font-weight:700;}' +
        '.rh-brand{font-size:19px;font-weight:800;}' +
        '.rh-muted{font-size:12px;color:#4C4C4D;}' +
        '.rh-for{font-size:13px;color:#4C4C4D;}' +
        '.rh-addr{font-size:20px;font-weight:800;}' +
        '.rh-band{display:inline-block;background:' + cond.color + ';color:#fff;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;text-transform:uppercase;letter-spacing:.04em;}' +
        '.rh-headline{font-size:16px;font-weight:700;margin-top:8px;}' +
        '.rh-h2{font-size:15px;margin:18px 0 4px;}' +
        '.rh-next{border-left:4px solid ' + accent + ';}' +
        '.rh-next-h{font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:' + navy + ';}' +
        '.rh-next .rh-p{margin-bottom:0;}' +
        '@media (max-width:560px){.rh-grid{grid-template-columns:1fr;}}' +
        '@media print{body{background:#fff;}.rh-summary{page-break-after:always;break-after:page;}}' +
      '</style></head><body><div class="rh-wrap">' +
      '<div class="rh-top">' +
        (logo ? '<img class="rh-logo" src="' + esc(logo) + '" alt="' + brandName + '">' : '') +
        '<div><div class="rh-h rh-eyebrow">Roof Health Report</div>' +
        '<div class="rh-h rh-brand">' + brandName + '</div></div></div>' +
      '<section class="rh-page rh-summary">' +
        '<div class="rh-for">Prepared for</div>' +
        '<div class="rh-h rh-addr">' + address + '</div>' +
        (dateStr ? '<div class="rh-muted">' + dateStr + '</div>' : '') +
        '<div class="rh-muted">From ' + esc(photoLine) + '</div>' +
        '<div class="rh-box">' +
          '<div class="rh-band">' + esc(cond.band) + '</div>' +
          '<div class="rh-h rh-headline">' + esc(cond.headline) + '</div>' +
        '</div>' +
        '<h2 class="rh-h rh-h2">Condition summary</h2>' +
        areasHtml +
        findingsHtml +
        (repSummary ? '<p class="rh-p">' + esc(repSummary) + '</p>' : '') +
        '<div class="rh-box rh-next">' +
          '<div class="rh-h rh-next-h">Recommended next step</div>' +
          '<p class="rh-p">' + esc(next) + '</p>' +
        '</div>' +
        contact +
        '<p class="rh-small">This report shows only the areas in the photos, as they looked on the dates shown. It is a record of what was photographed, not a guarantee of the roof\'s condition.</p>' +
      '</section>' +
      (figures
        ? '<section class="rh-page"><h2 class="rh-h rh-h2">Photos</h2><div class="rh-grid">' + figures + '</div></section>'
        : '') +
      '</div></body></html>';
  }

  // ── Browser glue: build it from the open job's photos, save, preview,
  // and share only when the rep says so. Not exercised in node.
  function loadJobPhotos(leadId) {
    var w = root;
    if (w && typeof w.getDocs === 'function' && typeof w.query === 'function' &&
        typeof w.collection === 'function' && typeof w.where === 'function' && w.db && w._user) {
      // Same team-visible scopes the photo report and the gallery use.
      var scopes = (typeof w._photoQueryScopes === 'function')
        ? w._photoQueryScopes(leadId)
        : [w.where('leadId', '==', leadId), w.where('userId', '==', w._user.uid)];
      return w.getDocs(w.query.apply(null, [w.collection(w.db, 'photos')].concat(scopes)))
        .then(function (snap) { return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); });
    }
    var cached = (w && w._photoCache && w._photoCache[leadId]) || (w && w._customerId === leadId ? w._allPhotos : null);
    return Promise.resolve(Array.isArray(cached) ? cached.slice() : []);
  }
  function leadAddress(lead) {
    if (!lead) return '';
    if (lead.address) return String(lead.address);
    return [lead.street, lead.city, lead.state, lead.zip].filter(Boolean).join(', ');
  }
  async function buildFromJobPhotos(leadId, input) {
    var w = root; input = input || {};
    var toast = function (m, t) { if (w && typeof w.showToast === 'function') w.showToast(m, t); };
    leadId = leadId || (w && w._customerId) || null;
    if (!leadId || !w || !w._user) { toast(!w || !w._user ? 'Must be logged in' : 'No customer selected', 'error'); return null; }
    var Engine = w.InspectionReportEngine;
    var ready = function (e) { return !!e && !e.__nbdLazyPhotosStub && typeof e.saveReport === 'function'; };
    if (!ready(Engine) && w.ScriptLoader && typeof w.ScriptLoader.loadBundle === 'function') {
      toast('Loading the report engine…', 'info');
      try { await w.ScriptLoader.loadBundle('photos'); } catch (_) { /* guard below */ }
      Engine = w.InspectionReportEngine;
    }
    if (!ready(Engine)) { toast('Roof Report engine not ready', 'error'); return null; }
    var raw;
    try { raw = await loadJobPhotos(leadId); } catch (e) {
      toast('Could not load photos — ' + ((e && e.message) || 'try again'), 'error'); return null;
    }
    var picked = selectReportPhotos(raw);
    if (!picked.length) { toast('No photos on this job yet — add some first', 'error'); return null; }
    try {
      var lead = (w._leads || []).find(function (l) { return l && l.id === leadId; }) ||
        ((w._currentLead && w._currentLead.id === leadId) ? w._currentLead : null);
      var b = (typeof w._brand === 'function' && w._brand()) || {};
      var contact = b.contact || {}, colors = b.colors || {};
      var brand = {
        name: b.entityName || b.legalName || b.displayName || '',
        logoUrl: (typeof w._brandLogoSrc === 'function' && w._brandLogoSrc()) || b.logoUrl || '',
        accent: colors.accent || '',
        navy: colors.primary || '',
        phone: contact.phone || '',
        email: contact.email || ''
      };
      var dateStr = '';
      try { dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); } catch (_) {}
      var address = leadAddress(lead);
      var html = buildRoofHealthPhotoReportHtml({ address: address }, picked, brand,
        { dateStr: dateStr, summary: input.summary || '', nextStep: input.nextStep || '' });
      toast('Building roof report…', 'info');
      var reportId = await Engine.saveReport(leadId, 'roof-health', {
        html: html,
        type: 'Roof Health Report',
        data: { source: 'job-photos', photoCount: picked.length },
        photoIds: picked.map(function (p) { return p.id; }).filter(Boolean),
        propertyAddress: address,
        inspectorName: '',
        inspectionDate: ''
      });
      if (!reportId) return null;
      if (w.NBDDocViewer && typeof w.NBDDocViewer.open === 'function') {
        w.NBDDocViewer.open({ html: html, title: 'Roof Health Report', filename: 'roof-health-report.html' });
      }
      // Nothing goes to the homeowner unless the rep says so: the share link
      // (and its email, when one is on file) is the rep's choice.
      var ask = w.nbdConfirm || function (m) { return Promise.resolve(w.confirm(m)); };
      var yes = await ask('Send the homeowner a link to this Roof Health Report now? If an email is on file, the link is emailed to them.');
      if (yes && typeof Engine._shareReport === 'function') await Engine._shareReport(reportId);
      else toast('Saved. Nothing was sent to the homeowner.', 'success');
      return reportId;
    } catch (e) {
      console.error('[roof-report] buildFromJobPhotos failed:', e);
      toast('Could not build roof report', 'error');
      return null;
    }
  }

  var api = {
    buildRoofReportHtml: buildRoofReportHtml,
    scoreNarrative: scoreNarrative,
    buildRoofHealthPhotoReportHtml: buildRoofHealthPhotoReportHtml,
    selectReportPhotos: selectReportPhotos,
    toRoofPhoto: toRoofPhoto,
    photoDate: photoDate,
    photoConditionSummary: photoConditionSummary,
    recommendedNextStep: recommendedNextStep,
    customerText: customerText,
    buildFromJobPhotos: buildFromJobPhotos
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.RoofReport = api;
})(typeof window !== 'undefined' ? window : this);
