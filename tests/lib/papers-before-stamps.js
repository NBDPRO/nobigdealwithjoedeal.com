/**
 * For suites about something else. Their papers and links carry no stamp of what they were made from
 * (functions/doc-send-checks.js paperStamp), and the real check refuses such a paper on every route. Requiring this file lets
 * an unstamped paper through, for this process only; one that does carry a stamp is checked as in production.
 * The refusal itself is tested in paper-stamp-2027-01-01.test.js.
 */
'use strict';
const PA = require('../../functions/doc-send-checks');
const real = PA.paperMoved;
PA.paperMoved = (stamp, ...rest) => (stamp == null ? '' : real(stamp, ...rest));
