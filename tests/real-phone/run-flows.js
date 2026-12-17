#!/usr/bin/env node
/*
 * run-flows.js — run the NBD Pro real-phone flows (flows.json) on an Android
 * phone through Google's Artemis (github.com/google/artemis, Apache-2.0).
 *
 * Artemis runs on the computer the phone is plugged into (USB debugging on).
 * This script only calls its documented CLI once per flow:
 *
 *   uv run artemis run "<instruction>" --profile flash
 *
 * Nothing here installs anything, signs in, or holds a password. The phone's
 * Chrome must already be signed in to the E2E test account by hand
 * (tests/e2e/README.md, Path A). The first flow stops the run if any other
 * account is signed in.
 *
 * Usage (from the repo root):
 *   node tests/real-phone/run-flows.js --list
 *   node tests/real-phone/run-flows.js --dry-run
 *   ARTEMIS_DIR=C:\code\artemis NBD_E2E_EMAIL=playwright-e2e@nobigdealwithjoedeal.com \
 *     node tests/real-phone/run-flows.js [--only lead-intake,customer-page] [--profile pro]
 *
 * Results go to tests/real-phone/results/ (git-ignored): one JSON per run.
 * Runbook: documentation/runbooks/REAL-PHONE-ARTEMIS.md
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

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

function loadFlows(file) {
  return JSON.parse(fs.readFileSync(file || FLOWS_PATH, 'utf8'));
}

function buildInstruction(flow, doc, email) {
  const body = flow.instruction
    .split('{{TEST_NAME}}').join(doc.testName)
    .split('{{E2E_EMAIL}}').join(email || '{{E2E_EMAIL}}');
  return SAFETY_RULES + '\n\nTask: ' + body;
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

function buildCommand(instruction, profile) {
  return { cmd: 'uv', args: ['run', 'artemis', 'run', instruction, '--profile', profile] };
}

function parseArgs(argv) {
  const out = { list: false, dryRun: false, only: null, profile: process.env.ARTEMIS_PROFILE || 'flash' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--only') out.only = argv[++i];
    else if (a === '--profile') out.profile = argv[++i];
    else throw new Error('unknown option: ' + a);
  }
  if (!['flash', 'pro'].includes(out.profile)) throw new Error('--profile must be flash or pro');
  return out;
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
      const { cmd, args } = buildCommand(buildInstruction(f, doc, email || null), opts.profile);
      console.log('# ' + f.id + '\n' + cmd + ' ' + args.map((x) => JSON.stringify(x)).join(' ') + '\n');
    }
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

  const env = Object.assign({}, process.env, {
    // Joe installs the on-phone Accessibility Helper himself (runbook step), not a run.
    ARTEMIS_HELPER_AUTO_INSTALL: process.env.ARTEMIS_HELPER_AUTO_INSTALL || 'false',
  });

  const results = [];
  let stopped = null;
  for (const f of flows) {
    const { cmd, args } = buildCommand(buildInstruction(f, doc, email), opts.profile);
    console.log('\n=== ' + f.id + ': ' + f.title);
    const started = Date.now();
    const r = spawnSync(cmd, args, { cwd: artemisDir, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const ok = !r.error && r.status === 0;
    const out = (r.stdout || '') + (r.stderr || '');
    process.stdout.write(out.slice(-4000));
    results.push({ id: f.id, ok, exitCode: r.status, error: r.error ? String(r.error.message) : null, seconds: Math.round((Date.now() - started) / 1000), passWhen: f.passWhen, outputTail: out.slice(-4000) });
    console.log((ok ? 'PASS ' : 'FAIL ') + f.id);
    if (!ok && f.stopRunOnFail) { stopped = f.id; break; }
  }

  const dir = path.join(HERE, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  fs.writeFileSync(file, JSON.stringify({ profile: opts.profile, stoppedAt: stopped, results }, null, 2));
  const failed = results.filter((x) => !x.ok).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed' + (stopped ? ' (stopped at ' + stopped + ')' : '') + '. Saved ' + path.relative(process.cwd(), file));
  return failed ? 1 : 0;
}

module.exports = { SAFETY_RULES, loadFlows, buildInstruction, pickFlows, buildCommand, parseArgs };

if (require.main === module) {
  try { process.exitCode = main(); } catch (e) { console.error(e.message); process.exitCode = 2; }
}
