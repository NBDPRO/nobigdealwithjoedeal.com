'use strict';
// JSON for a "no phone number in here" check, with the clock taken out.
//
// WHY (2026-12-30): suites that scan a stored record for /555/ or /513/ also read its timestamps, so a run
// that lands on "…T21:49:53.555Z" failed with nothing wrong: three merge-queue runs and one PR run in four
// days. Only a value that is a whole ISO time is replaced: digits anywhere else are still seen.
const WHOLE_ISO_TIME = /"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z"/g;
module.exports = (value) => String(JSON.stringify(value)).replace(WHOLE_ISO_TIME, '"(time)"');
