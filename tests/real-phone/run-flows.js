#!/usr/bin/env node
/*
 * run-flows.js — run the NBD Pro real-phone flows (flows.json) on an Android
 * phone through Google's Artemis (github.com/google/artemis, Apache-2.0).
 *
 * This is the layer above the Playwright suite, not a replacement for it.
 * Playwright (tests/e2e, in CI) pins known behaviour on emulated screens with
 * scripted steps. Artemis reads the real phone's screen like a person would,
 * runs each flow in plain English, checks the screen against QC_CHECKLIST and
 * writes a plain-English bug report with a screen recording per flow.
 *
 * Artemis runs on the computer the phone is plugged into (USB debugging on).
 * This script only calls its documented CLI once per flow:
 *
 *   uv run artemis run "<instruction>" --profile flash --standalone ...
 *
 * Nothing here installs anything, signs in, or holds a password or API key.
 * The key lives in Artemis's own .env on Joe's computer. The phone's Chrome
 * must already be signed in to the E2E test account by hand
 * (tests/e2e/README.md, Path A). The first flow stops the run if any other
 * account is signed in.
 *
 * Free or paid Gemini: the same key and the same models. Free is a key from a
 * Google project with no billing; paid is that project with billing turned on.
 * --tier only sets the pause between flows (the free tier allows few requests
 * a minute) and labels the report. A free-tier daily limit stops the run with
 * a clear message instead of failing every flow after it.
 *
 * Usage (from the repo root):
 *   node tests/real-phone/run-flows.js --list
 *   node tests/real-phone/run-flows.js --dry-run
 *   ARTEMIS_DIR=C:\code\artemis NBD_E2E_EMAIL=<test account email> \
 *     node tests/real-phone/run-flows.js [--only lead-intake,customer-page]
 *       [--profile flash|pro] [--tier free|paid] [--pause <seconds>]
 *
 * Optional: ANDROID_SERIAL=<serial from `adb devices`> when more than one
 * phone is plugged in.
 *
 * Results go to tests/real-phone/results/<run>/ (git-ignored): run.json, one
 * folder per flow (result.json, the recording and step trace) and REPORT.md
 * (build-report.js).
 * Runbook: documentation/runbooks/REAL-PHONE-ARTEMIS.md
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { writeReport } = require('./build-report.js');

const HERE = __dirname;
const FLOWS_PATH = path.join(HERE, 'flows.json');

// Put in front of every instruction. The guard test checks it stays.
const SAFETY_RULES = [
  'You are testing the NBD Pro web app in Chrome on this phone with a test account.',
  'Stay on nobigdealwithjoedeal.com. Do not open other apps except Chrome and the photo picker when a step asks for it.',
  'Never tap Send, Email, Text, Call, Share, Sign, Pay or any payment link.',
  'Never delete anything unless this step tells you to, and then only the record it names.',
  'Never type a password or a code. If the app asks for one, stop and mark the task failed.',
  'Only create or change records whose name starts with [E2E].',
].join(' ');

// Put after every task. What a careful person checks on a real phone screen,
// beyond whether the task worked. Each finding goes in the bug list.
const QC_CHECKLIST = [
  'While you work, check every screen you see on this phone and report as a bug anything that:',
  '(1) is cut off, overlaps something else, or runs off the side so the page scrolls sideways;',
  '(2) is too small to read or too small to tap with a thumb, or sits so close to another button that a tap could hit the wrong one;',
  '(3) is hidden by the on-screen keyboard while you type in it, or leaves the Save button out of reach while the keyboard is open;',
  '(4) shows an error, a blank area, a spinner that never stops, or text like undefined, NaN or [object Object];',
  '(5) takes more than about 5 seconds to respond after a tap;',
  '(6) would confuse a homeowner or a roofer, such as a wrong label, a misspelling, or a button that does something other than its name says;',
  '(7) shows a price, total or date that does not add up with what is on the screen.',
  'Do not report the same bug twice.',
].join(' ');

// Passed to Artemis as --output-description so every flow ends with the same
// structured result. build-report.js reads it.
const OUTPUT_DESCRIPTION = [
  'A JSON object with these keys:',
  '"passed": true if the task worked and its pass condition was met, otherwise false;',
  '"summary": one plain-English sentence on what happened;',
  '"bugs": a list, empty if none, where each bug is an object with',
  '"severity" ("blocker" if it stops the task, "major" if a user would likely get it wrong or give up, "minor" for anything else),',
  '"screen" (the page or section, in words),',
  '"what_happened" (what you saw, in plain English),',
  '"expected" (what should have happened),',
  '"step" (the step number in this run where you saw it).',
].join(' ');

// Free-tier quota errors from the Gemini API. When one shows, every later flow
// would fail the same way, so the run stops.
const QUOTA_RE = /RESOURCE_EXHAUSTED|\b429\b|quota exceeded|rate limit exceeded/i;

const DEFAULT_PAUSE = { free: 30, paid: 0 };

function loadFlows(file) {
  return JSON.parse(fs.readFileSync(file || FLOWS_PATH, 'utf8'));
}

function buildInstruction(flow, doc, email) {
  const body = flow.instruction
    .split('{{TEST_NAME}}').join(doc.testName)
    .split('{{E2E_EMAIL}}').join(email || '{{E2E_EMAIL}}');
  return SAFETY_RULES + '\n\nTask: ' + body + '\n\nPass when: ' + flow.passWhen + '\n\nQuality checks: ' + QC_CHECKLIST;
}

function pickFlows(doc, only) {
  const enabled = doc.flows.filter((f) => f.enabled !== false);
  if (!only) return enabled;
  const want = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
  const unknown = [...want].filter((id) => !doc.flows.some((f) => f.id === id));
  if (unknown.length) throw new Error('unknown flow id: ' + unknown.join(', '));
  // The account check always runs first, even with --only.
  return doc.flows.filter((f) => f.id === 'signed-in-check' || (want.has(f.id) && f.enabled !== false));
}

// extra: { testName, tracesPath, serial } — all optional (the dry run and the
// guard test call it without them).
function buildCommand(instruction, profile, extra) {
  const x = extra || {};
  const args = ['run', 'artemis', 'run', instruction, '--profile', profile,
    '--standalone', '--output-description', OUTPUT_DESCRIPTION, '--force-output-synthesis'];
  if (x.testName) args.push('--test-name', x.testName);
  if (x.tracesPath) args.push('--traces-path', x.tracesPath);
  if (x.serial) args.push('--device-serial', x.serial);
  return { cmd: 'uv', args };
}

function isQuotaError(text) {
  return QUOTA_RE.test(text || '');
}

function parseArgs(argv) {
  const out = {
    list: false, dryRun: false, only: null,
    profile: process.env.ARTEMIS_PROFILE || 'flash',
    tier: process.env.ARTEMIS_TIER || 'free',
    pause: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--only') out.only = argv[++i];
    else if (a === '--profile') out.profile = argv[++i];
    else if (a === '--tier') out.tier = argv[++i];
    else if (a === '--pause') out.pause = Number(argv[++i]);
    else throw new Error('unknown option: ' + a);
  }
  if (!['flash', 'pro'].includes(out.profile)) throw new Error('--profile must be flash or pro');
  if (!['free', 'paid'].includes(out.tier)) throw new Error('--tier must be free or paid');
  if (out.pause === null) out.pause = DEFAULT_PAUSE[out.tier];
  if (!Number.isFinite(out.pause) || out.pause < 0) throw new Error('--pause must be a number of seconds, 0 or more');
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function sleep(seconds) {
  if (seconds > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const doc = loadFlows();

  if (opts.list) {
    for (const f of doc.flows) {
      const tag = f.enabled === false ? ' (off: ' + f.disabledReason + ')' : f.writes ? ' (writes test data)' : '';
      console.log(f.id.padEnd(22) + f.title + tag);
    }
    return 0;
  }

  const email = process.env.NBD_E2E_EMAIL || '';
  const flows = pickFlows(doc, opts.only);

  if (opts.dryRun) {
    for (const f of flows) {
      const { cmd, args } = buildCommand(buildInstruction(f, doc, email || null), opts.profile, { testName: f.id });
      console.log('# ' + f.id + '\n' + cmd + ' ' + args.map((x) => JSON.stringify(x)).join(' ') + '\n');
    }
    console.log('# tier ' + opts.tier + ', ' + opts.pause + 's pause between flows');
    return 0;
  }

  const artemisDir = process.env.ARTEMIS_DIR;
  if (!artemisDir || !fs.existsSync(path.join(artemisDir, 'pyproject.toml'))) {
    console.error('Set ARTEMIS_DIR to the folder where google/artemis is cloned and set up (./start.sh or start.bat).');
    return 2;
  }
  if (!/@/.test(email)) {
    console.error('Set NBD_E2E_EMAIL to the E2E test account email (tests/e2e/README.md). The run checks the phone is signed in to it.');
    return 2;
  }

  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = path.join(HERE, 'results', runId);
  fs.mkdirSync(runDir, { recursive: true });

  const baseEnv = Object.assign({}, process.env, {
    // Joe installs the on-phone Accessibility Helper himself (runbook step), not a run.
    ARTEMIS_HELPER_AUTO_INSTALL: process.env.ARTEMIS_HELPER_AUTO_INSTALL || 'false',
  });

  const results = [];
  let stopped = null;
  let stopReason = null;
  flows.forEach((f, i) => {
    if (stopped) return;
    if (i > 0) sleep(opts.pause);
    const flowDir = path.join(runDir, f.id);
    fs.mkdirSync(flowDir, { recursive: true });
    const resultFile = path.join(flowDir, 'result.json');
    const { cmd, args } = buildCommand(buildInstruction(f, doc, email), opts.profile, {
      testName: f.id, tracesPath: flowDir, serial: process.env.ANDROID_SERIAL || null,
    });
    console.log('\n=== ' + f.id + ': ' + f.title);
    const started = Date.now();
    const env = Object.assign({}, baseEnv, { RESULTS_OUTPUT_PATH: resultFile });
    const r = spawnSync(cmd, args, { cwd: artemisDir, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const out = (r.stdout || '') + (r.stderr || '');
    fs.writeFileSync(path.join(flowDir, 'artemis-output.log'), out);
    process.stdout.write(out.slice(-4000));
    const output = readJson(resultFile);
    const exitOk = !r.error && r.status === 0;
    // A clean exit is not a pass: the flow passes only when Artemis's own
    // result says the task worked and its pass condition was met.
    const ok = exitOk && !!(output && output.passed === true);
    results.push({
      id: f.id, title: f.title, ok, exitCode: r.status, error: r.error ? String(r.error.message) : null,
      seconds: Math.round((Date.now() - started) / 1000), passWhen: f.passWhen, output,
      folder: path.relative(runDir, flowDir),
    });
    console.log((ok ? 'PASS ' : 'FAIL ') + f.id);
    if (!ok && isQuotaError(out)) {
      stopped = f.id;
      stopReason = opts.tier === 'free'
        ? 'Gemini free-tier limit reached. Run the rest later with --only, or turn on billing for the key\'s Google project and use --tier paid.'
        : 'Gemini rate limit reached. Wait a few minutes and run the rest with --only.';
      if (flows.some((g) => g.id === 'cleanup')) stopReason += ' The [E2E] test lead may still be there: run --only cleanup once the limit resets.';
    } else if (!ok && f.stopRunOnFail) {
      stopped = f.id;
      stopReason = 'The account check failed, so no other flow ran.';
    }
  });

  const run = { runId, tier: opts.tier, profile: opts.profile, stoppedAt: stopped, stopReason, results };
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run, null, 2));
  const reportFile = writeReport(runDir, run);
  const failed = results.filter((x) => !x.ok).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed' + (stopped ? ' (stopped at ' + stopped + ': ' + stopReason + ')' : '') + '.');
  console.log('Report: ' + path.relative(process.cwd(), reportFile));
  return failed ? 1 : 0;
}

module.exports = {
  SAFETY_RULES, QC_CHECKLIST, OUTPUT_DESCRIPTION, DEFAULT_PAUSE,
  loadFlows, buildInstruction, pickFlows, buildCommand, parseArgs, isQuotaError,
};

if (require.main === module) {
  try { process.exitCode = main(); } catch (e) { console.error(e.message); process.exitCode = 2; }
}
