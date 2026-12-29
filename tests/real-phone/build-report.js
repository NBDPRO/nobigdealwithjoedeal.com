#!/usr/bin/env node
/*
 * build-report.js — turn one real-phone run (tests/real-phone/results/<run>/)
 * into REPORT.md: a plain-English bug list, worst first, each with the screen
 * it was on and a link to that flow's step screenshots (trace.gif) and screen
 * recording, then one line per flow.
 *
 * run-flows.js calls writeReport() at the end of every run. Run it by hand to
 * rebuild a report:
 *   node tests/real-phone/build-report.js tests/real-phone/results/<run>
 *
 * Everything in a flow's result.json was written by the AI from what it saw
 * on the phone, so it is shown as text only: no HTML, and any web address in
 * it is replaced with "link removed".
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SEVERITY_ORDER = { blocker: 0, major: 1, minor: 2 };

// One line of plain text, safe inside a Markdown list or table.
function clean(value, max) {
  let s = value === undefined || value === null ? '' : String(value);
  s = s.replace(/\b(?:https?|ftp|file):\/\/[^\s)\]]+/gi, 'link removed').replace(/\bwww\.[^\s)\]]+/gi, 'link removed');
  s = s.replace(/[\r\n\t]+/g, ' ').replace(/[<>]/g, '').replace(/\|/g, '/').replace(/[\[\]]/g, '').trim();
  const limit = max || 400;
  return s.length > limit ? s.slice(0, limit - 1) + '…' : s;
}

// clean(), ending in a full stop so two fields don't run together.
function sentence(value) {
  const s = clean(value);
  return !s || /[.!?…]$/.test(s) ? s : s + '.';
}

function severityOf(bug) {
  const s = String((bug && bug.severity) || '').toLowerCase();
  return s in SEVERITY_ORDER ? s : 'minor';
}

// Finds the first file named `name` under dir (Artemis puts the trace in a
// timestamped subfolder of the flow folder).
function findFile(dir, name) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return null; }
  for (const e of entries) if (e.isFile() && e.name === name) return path.join(dir, e.name);
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const hit = findFile(path.join(dir, e.name), name);
    if (hit) return hit;
  }
  return null;
}

function mediaLinks(runDir, result) {
  if (!runDir || !result.folder) return '';
  const flowDir = path.join(runDir, result.folder);
  const out = [];
  const gif = findFile(flowDir, 'trace.gif');
  const mp4 = findFile(flowDir, 'recording.mp4');
  if (gif) out.push('[screenshots](' + path.relative(runDir, gif).split(path.sep).join('/') + ')');
  if (mp4) out.push('[recording](' + path.relative(runDir, mp4).split(path.sep).join('/') + ')');
  return out.join(', ');
}

function collectBugs(run) {
  const bugs = [];
  for (const r of run.results || []) {
    const list = r.output && Array.isArray(r.output.bugs) ? r.output.bugs : [];
    for (const b of list) bugs.push({ flow: r, bug: b, severity: severityOf(b) });
  }
  bugs.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return bugs;
}

function buildReport(run, runDir) {
  const results = run.results || [];
  const passed = results.filter((r) => r.ok).length;
  const bugs = collectBugs(run);
  const count = (s) => bugs.filter((b) => b.severity === s).length;
  const lines = [];

  lines.push('# Real-phone test report, ' + clean(run.runId, 60));
  lines.push('');
  lines.push('Gemini ' + clean(run.tier, 10) + ' tier, ' + clean(run.profile, 10) + ' profile. ' +
    passed + ' of ' + results.length + ' flows passed. ' +
    bugs.length + (bugs.length === 1 ? ' bug: ' : ' bugs: ') + count('blocker') + ' blocker, ' + count('major') + ' major, ' + count('minor') + ' minor.');
  if (run.stoppedAt) {
    lines.push('');
    lines.push('Stopped at ' + clean(run.stoppedAt, 60) + '. ' + clean(run.stopReason, 300));
  }
  lines.push('');
  lines.push('The bugs below are what the AI saw on the phone. Check each one on the phone or in the recording before fixing it.');

  lines.push('');
  lines.push('## Bugs');
  lines.push('');
  if (!bugs.length) lines.push('None reported.');
  for (const { flow, bug, severity } of bugs) {
    const where = clean(bug.screen, 80) || 'unknown screen';
    const step = bug.step !== undefined && bug.step !== null ? ', step ' + clean(bug.step, 10) : '';
    const media = mediaLinks(runDir, flow);
    lines.push('- **' + severity[0].toUpperCase() + severity.slice(1) + ', ' + where + ':** ' +
      sentence(bug.what_happened) + ' Expected: ' + sentence(bug.expected) +
      ' (' + clean(flow.id, 40) + step + (media ? '; ' + media : '') + ')');
  }

  lines.push('');
  lines.push('## Flows');
  lines.push('');
  lines.push('| Flow | Result | What happened | Time | Media |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const r of results) {
    let what = r.output && r.output.summary ? clean(r.output.summary, 200) : '';
    if (!r.output) what = r.exitCode === 0 ? 'Artemis wrote no result for this flow.' : 'Artemis stopped with an error; see artemis-output.log.';
    lines.push('| ' + clean(r.id, 40) + ' | ' + (r.ok ? 'Pass' : 'Fail') + ' | ' + what + ' | ' +
      (Number.isFinite(r.seconds) ? r.seconds + 's' : '') + ' | ' + mediaLinks(runDir, r) + ' |');
  }
  lines.push('');
  return lines.join('\n');
}

function writeReport(runDir, run) {
  const data = run || JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));
  const file = path.join(runDir, 'REPORT.md');
  fs.writeFileSync(file, buildReport(data, runDir));
  return file;
}

module.exports = { buildReport, writeReport, collectBugs, clean };

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) { console.error('Usage: node tests/real-phone/build-report.js <results/run folder>'); process.exitCode = 2; }
  else console.log('Wrote ' + writeReport(path.resolve(dir)));
}
