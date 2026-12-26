/**
 * shingle-colors.js — the colors each shingle comes in, by catalog code
 * (2026-12-25). window.NBDShingleColors.
 *
 * Which shingle belongs to which package is roof-systems.js's job, not this
 * file's: this only answers "what colors does this code come in". The lists are
 * the makers' own, read Dec 25 2026 (gaf.com Timberline brochure and HDZ page;
 * tamko.com shingle colors and HailGuard pages). Both makers say color
 * availability changes by region, so nothing here is offered to a homeowner
 * until the rep ticks it (deal-choices.js). `regional` = the maker lists it for
 * some regions only.
 */
(function (root) {
  'use strict';
  const FLEX = ['Black Walnut', 'Olde English Pewter', 'Oxford Grey', 'Rustic Black', 'Rustic Cedar', 'Rustic Slate', 'Thunderstorm Grey', 'Weathered Wood'];
  const LINES = {
    'RFG 240-GAF-NS': { label: 'GAF Timberline NS', colors: ['Barkwood', 'Charcoal', 'Pewter Gray', 'Weathered Wood'] },
    'RFG 240-GAF-HDZ': {
      label: 'GAF Timberline HDZ',
      colors: ['Barkwood', 'Charcoal', 'Chestnut Valley', 'Cliffside', 'Hickory', 'Hunter Green', 'Midnight Mesa', 'Mission Brown', 'Pewter Gray', 'Shakewood', 'Sierra Sand', 'Slate', 'Weathered Wood'],
      regional: ['Birchwood', 'Biscayne Blue', 'Copper Canyon', 'Driftwood', 'Fox Hollow Gray', 'Golden Amber', 'Oyster Gray', 'Patriot Red', 'Sunset Brick', 'Williamsburg Slate'],
    },
    'RFG 240-GAF-UHDZ': { label: 'GAF Timberline UHDZ', colors: ['Barkwood', 'Charcoal', 'Pewter Gray', 'Shakewood', 'Slate', 'Weathered Wood'] },
    'RFG 240-TAMKO-HERITAGE': {
      label: 'TAMKO Heritage',
      colors: ['Antique Slate', 'Desert Sand', 'Olde English Pewter', 'Oxford Grey', 'Rustic Black', 'Rustic Brown', 'Rustic Cedar', 'Rustic Hickory', 'Rustic Redwood', 'Shadow Grey', 'Virginia Slate', 'Weathered Wood'],
    },
    'RFG 240-TAMKO-TITAN': {
      label: 'TAMKO Titan XT',
      colors: ['Antique Slate', 'Autumn Brown', 'Black Walnut', 'Desert Sand', 'Glacier White', 'Mountain Slate', 'Natural Timber', 'Olde English Pewter', 'Oxford Grey', 'Painted Desert', 'Rustic Black', 'Rustic Cedar', 'Rustic Evergreen', 'Rustic Hickory', 'Rustic Redwood', 'Rustic Slate', 'Shadow Grey', 'Thunderstorm Grey', 'Virginia Slate', 'Weathered Wood'],
    },
    'RFG 240-TAMKO-SFFLEX': { label: 'TAMKO StormFighter FLEX', colors: FLEX },
    'RFG 240-TAMKO-HAIL': { label: 'TAMKO HailGuard', colors: FLEX.slice() },
  };
  const API = {
    codes: Object.keys(LINES),
    has: (code) => Object.prototype.hasOwnProperty.call(LINES, String(code || '')),
    label: (code) => (API.has(code) ? LINES[code].label : ''),
    /** → [{ name, regional }] in the maker's list, the everywhere ones first. */
    colors: (code) => (API.has(code)
      ? LINES[code].colors.map((name) => ({ name, regional: false })).concat((LINES[code].regional || []).map((name) => ({ name, regional: true })))
      : []),
  };
  if (root) root.NBDShingleColors = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
