#!/usr/bin/env node
/*
 * check-log-2026-12-29.test.js: the check log on Money (flag progressBills, off). Built from payments already
 * recorded; never a bank number, never a check picture. Every name, number and amount is made up.
 * Run: node tests/check-log-2026-12-29.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('Check log');
const CL = require('../docs/pro/js/check-log.js'), IP = require('../docs/pro/js/invoice-pipeline.js');
const src = fs.readFileSync(path.join(__dirname, '../docs/pro/js/check-log.js'), 'utf8');

const day = (d) => new Date(2026, 10, d, 12);
const pay = (o) => Object.assign({ method: 'check', amount: 100, at: day(3), recordedBy: 'u1', recordedAt: day(3) }, o);
const invoices = [
  { id: 'i1', leadId: 'L1', customerName: 'Pat Sample', invoiceNumber: 'T-1', status: 'partial', payments: [
    pay({ reference: '1201', payer: 'insurance', proofStoragePath: 'payment-proofs/u/i1/1_c.jpg' }), pay({ method: 'zelle', amount: 40 }), pay({ amount: 250.1, at: day(9), recordedAt: day(9), depositedOn: '2026-11-10' })] },
  { id: 'i2', customerName: 'Lee Sample', status: 'sent', payments: [pay({ amount: 75, at: day(5) }), { method: 'check', amount: -75, at: day(5), reason: 'bounced', recordedBy: 'u1' }] },
  { id: 'i3', customerName: 'Void Sample', status: 'void', payments: [pay({})] },
  { id: 'i4', customerName: 'Old Sample', status: 'paid', payments: [pay({ amount: 10, at: day(1), reference: '011000015 123456789012' })] },
];

section('the list');
const rows = CL.rowsOf(invoices, IP.reversalPairs);
ok('checks only, newest first, none from a voided invoice', rows.map((r) => r.invoiceId + ':' + r.index).join() === 'i1:2,i2:0,i1:0,i4:0');
ok('number, day, amount, who from and which invoice', rows[2].number === '1201' && rows[2].cents === 10000 && rows[2].from === 'Insurance carrier' && rows[2].invoice === 'T-1' && rows[2].atMs === day(3).getTime());
ok('a reversed check stays, and counts for nothing', rows[1].reversed && JSON.stringify(CL.totals(rows)) === JSON.stringify({ count: 3, cents: 36010, waiting: 2, waitingCents: 11000 }));

section('never a bank number');
ok('a routing number, an account number and the line under a check are caught', ['011000015', '0110-0001-5', '|:011000015|: 123456789012', '12345678901'].every(CL.looksLikeBankNumber));
ok('a check number is not', !['1201', '00123', '1234567890', 'A-77', '123456789', ''].some(CL.looksLikeBankNumber));
ok('one typed long ago is not shown', rows[3].number === '' && !/011000015/.test(CL.html({ rows, show: 'all', max: 50, edit: null })));
const today = '2026-11-20';
ok('one typed now is refused, in the number or the name', !CL.check({ number: '011000015' }, rows[2], today).ok && !CL.check({ from: 'Pat 123456789012' }, rows[2], today).ok);
ok('the screen opens no picture and calls no reader', !/proofStoragePath|getBlob|httpsCallable|claude|vision|ocr|fetch\(/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));

section('the three typed fields');
ok('a good one is kept', JSON.stringify(CL.check({ number: '#1202', from: ' Pat  Sample ', depositedOn: '2026-11-04' }, rows[2], today).value) === JSON.stringify({ number: '1202', from: 'Pat Sample', depositedOn: '2026-11-04' }));
ok('a day before it came in, a day to come and a made-up day are refused', ['2026-11-02', '2026-11-21', '2026-02-31'].every((d) => !CL.check({ depositedOn: d }, rows[2], today).ok));
const before = JSON.stringify(invoices[0].payments), next = CL.patch(invoices[0].payments, 0, { number: '1202', from: 'Pat', depositedOn: '2026-11-04' });
ok('only those change: amount, day, method and who recorded it stay', ['amount', 'at', 'method', 'recordedBy', 'recordedAt', 'payer', 'proofStoragePath'].every((k) => next[0][k] === invoices[0].payments[0][k]) && next[0].reference === '1202' && next[1] === invoices[0].payments[1] && JSON.stringify(invoices[0].payments) === before);
ok('blank takes one off', !('depositedOn' in CL.patch(next, 0, { number: '', from: '', depositedOn: '' })[0]));
ok('names are escaped', !/<i>/.test(CL.html({ rows: CL.rowsOf([{ id: 'x', customerName: '<i>x</i>', payments: [pay({ checkFrom: '<i>y</i>' })] }], IP.reversalPairs), show: 'all', max: 50, edit: 'x:0', msg: '' })));

section('switched off');
global.window = undefined;
const money = fs.readFileSync(path.join(__dirname, '../docs/pro/js/money-dashboard.js'), 'utf8');
ok('the card on Money is behind the flag, and a viewer gets none', /function canCheckLog\(\) \{ return !!\(uid\(\) && claims\(\)\.role !== 'viewer' && [^}]*enabled\('progressBills'\)\); \}/.test(money) && /if \(!canCheckLog\(\)\) return '';/.test(money));
ok('invoices that could not be read are not "no checks"', /could not be read just now/.test(CL.html({ error: 'The invoices could not be read just now.' })));
done();
