/**
 * item-photos.js: a picture beside every item (2026-12-26, J-079; Joe: "item photos inside products and
 * templates"). Exposes NBDItemPhotos.
 *
 * dark-features.js fetches it with the supplierPricing flag, so nobody else downloads it. It adds a
 * small square to the lines of a job template (build screen, editor, template cards) and to the item
 * picker of the estimate builder:
 *   - the company's own photo of the product the line's estimate code is linked to
 *     (priceBook/{companyId}/productLinks, added on the Stores & prices sheet or with "Add photos")
 *   - no photo: a line drawing of that kind of item, drawn here, so nothing is ever an empty box
 *
 * It decorates those screens after they draw, so job-templates-ui.js and estimate-v2-ui.js are not
 * edited. Photos are read with getBlob into blob: URLs, only as they scroll into view, and stay
 * inside the CRM: no customer page or document gets one (Joe, 2026-11-18).
 */
(function () {
  'use strict';
  const root = typeof window !== 'undefined' ? window : null;

  // ---- the drawings: 48 x 48, [filled shape, lines] ----
  const ART = {
    shingle: ['M5 28h38v10H5zM8 18h32v10H8zM11 9h26v9H11z', 'M5 28h38v10H5zM8 18h32v10H8zM11 9h26v9H11zM14 28v10M24 28v7M34 28v10M17 18v7M27 18v10M20 9v9M30 9v6'],
    ridgecap: ['M4 31L24 17l20 14v6L24 23 4 37z', 'M4 31L24 17l20 14v6L24 23 4 37zM14 24v6M34 24v6M24 17v6'],
    starter: ['M5 17h38v14H5z', 'M5 17h38v14H5zM5 25h38M10 21h3M19 21h3M28 21h3M37 21h2'],
    roll: ['M12 11h24a5 8 0 0 1 0 16v13H16V27h-4z', 'M12 11a5 8 0 1 0 0 16 5 8 0 0 0 0-16zM12 17a1.500 2.500 0 1 0 0 4 1.500 2.500 0 0 0 0-4zM12 11h24a5 8 0 0 1 0 16v13H16V27M12 27h24'],
    icewater: ['M12 11h24a5 8 0 0 1 0 16v13H16V27h-4z', 'M12 11a5 8 0 1 0 0 16 5 8 0 0 0 0-16zM12 11h24a5 8 0 0 1 0 16v13H16V27M12 27h24M20 33q2-2 4 0t4 0 4 0'],
    ridgevent: ['M4 30L24 17l20 13v7L24 24 4 37z', 'M4 30L24 17l20 13v7L24 24 4 37zM9 29v3M14 26v3M19 22.500v3M29 22.500v3M34 26v3M39 29v3'],
    boxvent: ['M15 13h18l5 13H10zM14 26h20v7H14z', 'M15 13h18l5 13H10zM14 26v7M34 26v7M6 33h36v4H6zM20 30h8'],
    turbine: ['M24 6a13 10 0 1 0 0 20 13 10 0 0 0 0-20z', 'M24 6a13 10 0 1 0 0 20 13 10 0 0 0 0-20zM24 6c-8 6-8 14 0 20M24 6c8 6 8 14 0 20M24 6v20M18 26v8M30 26v8M12 40l6-6h12l6 6z'],
    powervent: ['M8 24a16 11 0 0 1 32 0z', 'M8 24a16 11 0 0 1 32 0zM15 24v8M33 24v8M6 32h36v5H6zM25 27l-3 4h4'],
    solarvent: ['M12 8h24l5 13H7z', 'M12 8h24l5 13H7zM20 8l-2 13M28 8l2 13M9.500 14.500h29M16 21v10M32 21v10M7 31h34v6H7z'],
    louver: ['M6 13h36v22H6z', 'M6 13h36v22H6zM11 19h26M11 24h26M11 29h26'],
    pipeboot: ['M12 34l7-14h10l7 14z', 'M19 20V7h10v13M12 34l7-14h10l7 14M16 26h16M5 41l5-7h28l5 7z'],
    dripedge: ['M4 18l12-9h28l-12 9zM4 18h28v12H4z', 'M4 18l12-9h28l-12 9zM4 18v12h28V18M44 9v12l-12 9M4 30l-1 5h28l1-5M31 35l11-8'],
    flashing: ['M12 7h18v20H12zM12 27h18l10 12H22z', 'M12 7h18v20H12zM12 27l10 12h18L30 27'],
    valley: ['M5 12l13 8 6-5 6 5 13-8v18l-13 8-6-5-6 5-13-8z', 'M5 12l13 8 6-5 6 5 13-8v18l-13 8-6-5-6 5-13-8zM18 20v18M24 15v18M30 20v18'],
    chimney: ['M15 7h18v26H15zM8 40l7-13v6h18v-6l7 13z', 'M15 7h18v26H15zM15 14h18M15 21h18M24 7v7M20 14v7M28 21v6M15 27L8 40h32l-7-13'],
    chimneycap: ['M7 17l17-9 17 9z', 'M7 17l17-9 17 9zM13 17v13M35 17v13M20 17v13M28 17v13M9 30h30v5H9zM15 35v6M33 35v6'],
    tube: ['M17 18h14v24H17z', 'M17 18h14v24H17zM17 18l5-6h4l5 6M22 12l1-7h2l1 7M17 24h14M17 36h14'],
    bucket: ['M11 16h26l-3 25H14z', 'M9 16h30M11 16l3 25h20l3-25M11 16a13 11 0 0 1 26 0M15 24h18l-1 9H16z'],
    nails: ['M8 9h10v3H8zM19 14h10v3H19zM30 9h10v3H30z', 'M8 9h10v3H8zM19 14h10v3H19zM30 9h10v3H30zM12 12v20l1 4 1-4V12M23 17v20l1 4 1-4V17M34 12v20l1 4 1-4V12'],
    sheet: ['M4 27l23-13 17 7-23 13z', 'M4 27l23-13 17 7-23 13zM4 27v4l17 7v-4M21 38l23-13v-4M13 27l17-9.500M20 30l17-10'],
    clip: ['M9 11h30v7H28v12h11v7H9v-7h11V18H9z', 'M9 11h30v7H28v12h11v7H9v-7h11V18H9z'],
    board: ['M4 31l31-17 9 4-31 17z', 'M4 31l31-17 9 4-31 17zM4 31v6l9 4v-6M13 41l31-17v-6'],
    gutter: ['M5 13h36c0 7-1 9-5 11s-3 9-7 9H5z', 'M5 13h36c0 7-1 9-5 11s-3 9-7 9H5zM5 18h35M12 13v5M24 13v5M36 13v5'],
    hanger: ['M7 13h34v5H7z', 'M7 13h34v5H7zM12 18v11a6 6 0 0 0 11 3M41 18c0 7-6 6-7 11M12 15.500h.1M36 15.500h.1'],
    downspout: ['M17 5h14v27H17zM17 32l-7 9h14l7-9z', 'M17 5h14v27l-7 9H10l7-9zM22 5v27M26 5v27M17 32h14M14 12h20M14 25h20'],
    splash: ['M5 29l13-13h25l-9 13z', 'M5 29l13-13h25l-9 13zM5 29v6h29l9-13v-6M34 29v6M14 27l8-8h15'],
    guard: ['M5 11h38v10H5z', 'M5 11h38v10H5zM5 16h38M11 11v10M17 11v10M23 11v10M29 11v10M35 11v10M8 21v14h22c4 0 4-5 7-7s3-4 3-7'],
    cable: ['M5 8h38v5H5z', 'M5 8h38v5H5zM8 13l6 22 6-22M20 13l6 22 6-22M32 13l6 22 4-15'],
    siding: ['M7 9h34v30H7z', 'M7 9h34v30H7zM7 16.500h34M7 24h34M7 31.500h34M19 9v7.500M30 16.500V24M15 24v7.500M27 31.500V39'],
    panel: ['M7 12h34v24H7z', 'M7 12h34v24H7zM14 12v24M21 12v24M28 12v24M35 12v24'],
    trim: ['M6 10h9v28H6zM15 31h27v7H15z', 'M6 10h9v21h27v7H6zM10.500 10v23.500H42'],
    coil: ['M20 9a15 15 0 1 0 0 30 15 15 0 0 0 0-30z', 'M20 9a15 15 0 1 0 0 30 15 15 0 0 0 0-30zM20 18a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 39h23v-5H31'],
    window: ['M10 7h28v34H10z', 'M10 7h28v34H10zM10 24h28M14 11h20v13H14zM14 24h20v13H14z'],
    door: ['M13 6h22v36H13z', 'M13 6h22v36H13zM17 11h14v12H17zM31 28v3M9 42h30'],
    skylight: ['M13 9h22l7 28H6z', 'M13 9h22l7 28H6zM17 14h14l5 18H12zM24 14v18'],
    drywall: ['M11 7h26v34H11z', 'M11 7h26v34H11zM16 12h.1M24 12h.1M32 12h.1M16 24h.1M24 24h.1M32 24h.1M16 36h.1M24 36h.1M32 36h.1'],
    paint: ['M7 9h27v11H7z', 'M7 9h27v11H7zM34 14h7v9H23v6M20 29h6v13h-6z'],
    insulation: ['M6 17q6-7 12 0t12 0 12 0v15q-6 7-12 0t-12 0-12 0z', 'M6 17q6-7 12 0t12 0 12 0v15q-6 7-12 0t-12 0-12 0zM18 17v15M30 17v15'],
    bag: ['M12 13l3-6h18l3 6v28H12z', 'M12 13l3-6h18l3 6v28H12zM12 13h24M17 21h14v11H17z'],
    masonry: ['M7 12h34v24H7z', 'M7 12h34v24H7zM7 20h34M7 28h34M18 12v8M30 20v8M18 28v8'],
    fence: ['M7 41V14l5-6 5 6v27zM19 41V14l5-6 5 6v27zM31 41V14l5-6 5 6v27z', 'M7 41V14l5-6 5 6v27zM19 41V14l5-6 5 6v27zM31 41V14l5-6 5 6v27zM3 21h42M3 33h42'],
    deck: ['M4 30l12-15h28l-10 15z', 'M4 30l12-15h28l-10 15zM11.500 30l12-15M19 30l12-15M26.500 30l12-15M4 30v6h30V30M34 36l10-15v-6'],
    labor: ['M11 30a13 13 0 0 1 26 0z', 'M11 30a13 13 0 0 1 26 0M6 30h36v5H6zM20 18v-5h8v5'],
    dumpster: ['M5 17h38l-4 20H9z', 'M5 12h38v5H5zM5 17l4 20h30l4-20M16 17l2 20M24 17v20M32 17l-2 20M13 41h.1M35 41h.1'],
    truck: ['M4 13h24v20H4zM28 20h9l7 7v6H28z', 'M4 13h24v20H4zM28 20h9l7 7v6H28zM12 32a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM35 32a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'],
    paper: ['M12 6h17l8 8v28H12z', 'M12 6h17l8 8v28H12zM29 6v8h8M18 21h13M18 27h13M18 33h8'],
    shield: ['M24 5l15 6v12c0 10-7 16-15 20C16 39 9 33 9 23V11z', 'M24 5l15 6v12c0 10-7 16-15 20C16 39 9 33 9 23V11zM17 24l5 5 9-10'],
    camera: ['M5 15h10l3-5h12l3 5h10v24H5z', 'M5 15h10l3-5h12l3 5h10v24H5zM24 19a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15z'],
    tarp: ['M6 13l18-5 18 5v22l-18 5-18-5z', 'M6 13l18-5 18 5v22l-18 5-18-5zM6 13l18 5 18-5M24 18v22M10 19h.1M38 19h.1M10 31h.1M38 31h.1'],
    ladder: ['M15 5h18v38H15z', 'M15 5v38M33 5v38M15 12h18M15 20h18M15 28h18M15 36h18'],
    magnet: ['M11 7h9v17a4 4 0 0 0 8 0V7h9v17a13 13 0 0 1-26 0z', 'M11 7h9v17a4 4 0 0 0 8 0V7h9v17a13 13 0 0 1-26 0zM11 14h9M28 14h9'],
    metal: ['M5 38V14h6l2-4 2 4h8l2-4 2 4h8l2-4 2 4h4v24z', 'M5 38V14h6l2-4 2 4h8l2-4 2 4h8l2-4 2 4h4v24zM13 14v24M25 14v24M37 14v24'],
    tile: ['M6 10h36v10a6 6 0 0 1-12 0 6 6 0 0 1-12 0 6 6 0 0 1-12 0zM12 26v8a6 6 0 0 0 12 0 6 6 0 0 0 12 0v-8z', 'M6 10h36v10a6 6 0 0 1-12 0 6 6 0 0 1-12 0 6 6 0 0 1-12 0zM18 10v10M30 10v10M12 26v8a6 6 0 0 0 12 0 6 6 0 0 0 12 0v-8M24 26v8'],
    bolt: ['M27 5L11 27h11l-3 16 18-24H25z', 'M27 5L11 27h11l-3 16 18-24H25z'],
    box: ['M24 6l17 9v18l-17 9-17-9V15z', 'M24 6l17 9v18l-17 9-17-9V15zM7 15l17 9 17-9M24 24v18M15.500 10.500l17 9'],
  };

  // ---- which drawing: the first rule that fits the name (or the code's own words) ----
  const RULES = [
    [/magnet|nail sweep/, 'magnet'], [/photo/, 'camera'], [/dumpster/, 'dumpster'], [/haul|deliver|truck|mobiliz|\bfuel\b/, 'truck'], [/permit|allowance|inspection fee/, 'paper'],
    [/warranty|certif/, 'shield'], [/\breport\b|supplement/, 'paper'], [/flex duct|iflex/, 'boxvent'], [/tarp|board-up|ground cover|jobsite protect/, 'tarp'], [/ladder|scaffold|roof jacks? \(set/, 'ladder'],
    [/heat cable|heat strip|de-ic/, 'cable'], [/electric(al|ian)|hookup|conduit/, 'bolt'],
    [/tear.?off|\blabor\b|adder|surcharge|per hour|\(hr\)|clean.?up|clean-out|cleaning|walk.?through|check\b|re-?nail|re-?seal\b|reset|removal|tune-up|\bwash\b|washing|debris|supervis|surface prep/, 'labor'], [/\bpaint(ing)?\b(?! prep)/, 'paint'],
    [/chimney cap|chase cover|chimney damper|shroud/, 'chimneycap'], [/chimney|cricket|saddle/, 'chimney'],
    [/skylight|sun tunnel|velux/, 'skylight'], [/pipe boot|pipe collar|vent boot|pipe flash|plumbing vent|roof cap|sealant ring|retrofit sleeve/, 'pipeboot'],
    [/roofivent(?!.*roto)/, 'boxvent'], [/downspout|\belbow|drain ext|leader/, 'downspout'], [/splash/, 'splash'], [/(gutter|leaf) (guard|screen|insert)|micro-?mesh|\bguard for\b|gutter insert/, 'guard'],
    [/joist hanger|structural hardware|hurricane clip/, 'clip'], [/hanger|strap kit/, 'hanger'], [/gutter apron|drip|\bgapr\b/, 'dripedge'], [/fiber cement/, 'siding'], [/sealant|caulk|adhesive|tube/, 'tube'], [/\bcement\b|mastic|primer|coating|sealer|repellent|stain\b|bucket|treatment/, 'bucket'], [/\bnails?\b|nailer|screws|fasteners?\b(?!.*trim)|lumanail|staple/, 'nails'],
    [/gutter|miter|end cap/, 'gutter'], [/starter/, 'starter'], [/hip ?(&|and|cap)|ridge cap|ridge shingle|hip & ridge/, 'ridgecap'],
    [/box vent/, 'boxvent'], [/soffit vent|louver|intake|exclusion|gable vent|baffle/, 'louver'], [/turbine|roto|whirlybird/, 'turbine'], [/solar/, 'solarvent'], [/power vent|power attic|attic power|attic fan|ventilator|exhaust/, 'powervent'],
    [/ridge vent|cobra|shinglevent|smartvent|edgevent/, 'ridgevent'], [/box vent|static|slant|turtle|ivent|\bvent\b|ventilation/, 'boxvent'],
    [/(ice|rain) (&|and) (water|ice)|moisture guard|storm ?guard|weather ?watch/, 'icewater'], [/synthetic slate/, 'tile'], [/underlayment|felt|rolled roofing|paper|house ?wrap|homewrap|synthetic|barrier/, 'roll'],
    [/valley/, 'valley'], [/tape|trim coil|\bcoil\b(?!.*nail)|moss-prevention strip/, 'coil'], [/h-?clip|spacer|snow guard/, 'clip'], [/osb|plywood|cdx|sheathing|deck(ing)? (sheet|replacement|patch)/, 'sheet'],
    [/flashing|kickout|headwall|counter|transition|parapet/, 'flashing'], [/j-?channel|f-?channel|corner|casing|drip cap|capping/, 'trim'], [/foam board|polyiso|insulation board/, 'insulation'], [/batten/, 'siding'], [/deck board|railing/, 'deck'], [/fascia|frieze|board|framing|rafter|trim|baseboard|lumber|rake/, 'board'], [/soffit/, 'panel'],
    [/slate|tile|shake|cedar/, 'tile'], [/standing seam|metal|corrugat|copper pan/, 'metal'], [/modified|membrane|tpo|epdm|flat roof/, 'roll'], [/siding|smartside|hardie|batten/, 'siding'],
    [/shingle|timberline|3-tab|landmark|duration|heritage|titan|stormfighter|hailguard|cambridge|berkshire|designer/, 'shingle'],
    [/window|egress/, 'window'], [/door/, 'door'], [/drywall|ceiling|water damage/, 'drywall'], [/paint/, 'paint'], [/insulation|foam|flex duct/, 'insulation'], [/mortar|concrete mix|bag\b/, 'bag'],
    [/masonry|tuckpoint|brick|retaining|stone/, 'masonry'], [/fence|gate/, 'fence'], [/deck|railing|trex|timbertech|footing|driveway|sidewalk|patio|concrete/, 'deck'],
  ];
  const BY_CATEGORY = { roofing_shingles: 'shingle', roofing_underlayment: 'roll', roofing_flashing: 'flashing', roofing_ventilation: 'boxvent', roofing_decking: 'sheet', roofing_labor: 'labor', gutters: 'gutter', siding: 'siding', windows_doors: 'window',
    interior: 'drywall', fencing: 'fence', decking: 'deck', insulation: 'insulation', painting: 'paint', concrete_masonry: 'masonry', roofing: 'shingle', labor: 'labor', disposal: 'dumpster', permits: 'paper', protection: 'tarp', emergency: 'tarp', equipment: 'ladder', warranty: 'shield' };
  const BY_CODE = [[/^LAB\b/, 'labor'], [/^DSP\b/, 'dumpster'], [/^PRM\b/, 'paper'], [/^WAR\b/, 'shield'], [/^EQP\b/, 'ladder']];

  /** The drawing for an item: { name, code, category } to a key of ART. */
  function kindOf(it) {
    const x = it || {}, name = String(x.name || '').toLowerCase(), code = String(x.code || '').toUpperCase();
    const hit = RULES.find((r) => r[0].test(name));
    if (hit) return hit[1];
    const c = BY_CODE.find((r) => r[0].test(code));
    return c ? c[1] : BY_CATEGORY[x.category] || 'box';
  }
  const svg = (kind, cls) => { const a = ART[kind] || ART.box; return '<svg class="' + (cls || 'ipx-art') + '" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + a[0] + '" fill="currentColor" fill-opacity=".14" stroke="none"/><path d="' + a[1] + '"/></svg>'; };

  // ---- which photo ----

  /**
   * Estimate codes whose picture is a library product's, for codes the price links leave out because a
   * PRICE would be a guess there (several brands fit). A picture of the same kind of part is not a
   * price: these only choose a photo, and a company's own code link always wins.
   */
  const PICTURE_OF = {
    'RFG NAIL-C': 'acc_003', 'RFG RIDG': 'flash_007', 'RFG RIDG-VNT': 'acc_006', 'RFG TURB': 'vent_006', 'RFG PWR': 'vent_003', 'RFG SOLAR': 'vent_004', 'RFG SKY-STD': 'acc_024',
    'CUP IWS-E': 'under_006', 'CUP KICK': 'acc_010', 'RFG KICK': 'acc_010', 'RFG HDWL': 'acc_010', 'RFG CNTR': 'acc_010', 'RFG PIPE-RTR': 'acc_009', 'GTR SPLASH': 'gutter_008', 'GTR EC': 'gutter_007', 'GTR MITR': 'gutter_007',
    'GTR HNG-H': 'gut_006', 'GTR GG-MESH': 'gutter_004', 'SPC HC': 'gut_007', 'SPC CHM-C': 'chim_001', 'SFT J-CH': 'siding_010', 'SFT DC': 'ext_006', 'SFT VNL-V': 'siding_007', 'FSC WD-06': 'rdeck_005', 'FSC AL-06': 'siding_008', 'FSC AL-08': 'siding_008', 'DSP 20YD': 'labor_007', 'DSP 30YD': 'labor_007', 'DSP 40YD': 'labor_007',
    'RFG SYN': 'under_009', 'RFG SYN-P': 'under_007', 'RFG SYN-HT': 'under_007', 'RFG IWS-HT': 'under_006', 'RFG STRT-PS': 'flash_008', 'RFG GAPR': 'flash_003', 'RFG RIDG-PRE': 'flash_007', 'RFG RIDG-VNT-PR': 'acc_006',
    'LAB CLN-M': 'acc_023',
  };
  /** One line's photo path or null. links: productLinks docs; codeMap: NBDPriceLogic.lineCodeMap(links). */
  function pathFor(line, byProduct, codeMap) {
    const l = line || {}, own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
    const of = (id) => (id && own(byProduct, id) ? byProduct[id] : null);
    if (l.productId) return of(l.productId);
    if (!l.code) return null;
    // null in the code map: two products claim the code, so neither one's photo is shown.
    if (own(codeMap, l.code)) return of(codeMap[l.code]);
    return own(PICTURE_OF, l.code) ? of(PICTURE_OF[l.code]) : null;
  }
  function photosByProduct(links) {
    const out = {};
    (links || []).forEach((l) => { if (l && l.id && l.photo && typeof l.photo.path === 'string') out[l.id] = l.photo.path; });
    return out;
  }

  const api = { ART, PICTURE_OF, kindOf, svg, art: (it, cls) => svg(kindOf(it), cls), pathFor, photosByProduct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || root.NBDItemPhotos || !root.document) return;
  const w = root, doc = w.document;
  w.NBDItemPhotos = api;

  // ---- on the page ----
  const PL = () => w.NBDPriceLedger;
  const on = () => !!(PL() && PL().enabled());
  const nameOf = (code) => { const c = w.NBD_XACT_CATALOG, it = c && c.find ? c.find(code) : null; return it ? { name: it.name || '', category: it.category || '' } : null; };
  let maps = null, reading = null, mapsFor = null;

  /** The company's photos and code links: one read, shared by every slot, read again after a change. */
  function load() {
    const key = PL() ? String(PL().companyKey() || '') : '';
    if (mapsFor !== key) { maps = null; reading = null; mapsFor = key; }
    if (maps) return Promise.resolve(maps);
    if (!reading) {
      reading = PL().photoLinks().then((links) => {
        if (mapsFor !== key) return null;
        maps = { byProduct: photosByProduct(links), codes: w.NBDPriceLogic ? w.NBDPriceLogic.lineCodeMap(links) : {} };
        return maps;
      }).catch((e) => { console.warn('[item-photos] read failed:', e && (e.code || e.message)); reading = null; return null; });
    }
    return reading;
  }
  function slot(it, cls) {
    const s = doc.createElement('span');
    s.className = 'ipx' + (cls ? ' ' + cls : '');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = svg(kindOf(it));
    s._ipx = { code: it.code || '', productId: it.productId || '' };
    return s;
  }
  // An empty read may only have come too early in a page load: look again, three times at most.
  const AGAIN_MS = [1500, 4000, 10000];
  function fill(slots, tried) {
    if (!slots.length) return;
    load().then((m) => {
      if (!m || !Object.keys(m.byProduct).length) {
        maps = null; reading = null;
        if ((tried || 0) < AGAIN_MS.length) setTimeout(() => fill(slots.filter((s) => s.isConnected), (tried || 0) + 1), AGAIN_MS[tried || 0]);
        if (!m) return;
      }
      const wrap = [];
      slots.forEach((s) => {
        const p = pathFor(s._ipx, m.byProduct, m.codes), had = s.querySelector('img');
        if (had) had.remove();
        if (!p) return;
        const img = doc.createElement('img');
        img.alt = ''; img.className = 'ipx-img'; img.setAttribute('data-prl-photo', p);
        s.appendChild(img);
        wrap.push(s);
      });
      wrap.forEach((s) => { PL().paintPhotos(s).catch(() => { /* the drawing stays */ }); });
    });
  }
  const itemOf = (code, name) => { const c = code ? nameOf(code) : null; return { code: code || '', name: name || (c && c.name) || '', category: (c && c.category) || '' }; };

  // One entry per screen: which rows, and where the square goes.
  const SCREENS = [
    { sel: '.v2-item[data-code]', add(el) { const s = slot(itemOf(el.getAttribute('data-code'), (el.querySelector('.name') || {}).textContent)); el.insertBefore(s, el.firstChild); return [s]; } },
    { sel: '.jt-row', add(el) {
      const main = el.querySelector('.jt-row-main'), pick = el.querySelector('select.jt-brand'), d = el.querySelector('.jt-row-desc'), nm = el.querySelector('.jt-row-name');
      if (!main) return [];
      const text = nm && nm.firstChild ? nm.firstChild.textContent : '', code = pick ? pick.value : d && nameOf(d.textContent.trim()) ? d.textContent.trim() : '';
      const s = slot(itemOf(code, code ? '' : text));
      el.insertBefore(s, main);
      return [s];
    } },
    { sel: '.jt-ed-item', add(el) {
      const c = el.querySelector('[data-jt-edi="code"]'), n = el.querySelector('[data-jt-edi="customName"]');
      const s = slot(itemOf(c ? c.value.trim() : '', n ? n.value : ''));
      el.insertBefore(s, el.firstChild);
      return [s];
    } },
    { sel: '.jt-card', add(el) {
      const box = el.querySelector('[data-id]'), t = box && w.JobTemplates && w.JobTemplates.get ? w.JobTemplates.get(box.getAttribute('data-id')) : null, desc = el.querySelector('.jt-card-desc');
      const list = t ? cardItems(t) : [];
      if (!list.length || !desc) return [];
      const row = doc.createElement('div');
      row.className = 'ipx-row';
      const out = list.map((it) => { const s = slot(it); row.appendChild(s); return s; });
      desc.parentNode.insertBefore(row, desc.nextSibling);
      return out;
    } },
  ];
  /** A template card shows up to four of its materials: parts a person could picture, not labor or fees. */
  const PLAIN = ['labor', 'dumpster', 'truck', 'paper', 'shield', 'camera', 'magnet', 'ladder', 'tarp', 'bolt', 'box'];
  function cardItems(t) {
    const seen = {}, all = [];
    (t.items || []).forEach((i) => {
      if (!i || i.optional) return;
      const it = i.custom ? itemOf('', i.custom.name) : itemOf(i.code), k = kindOf(it);
      if (seen[k] || PLAIN.indexOf(k) !== -1) return;
      seen[k] = true;
      all.push(it);
    });
    return all.slice(0, 4);
  }
  api.cardItems = cardItems;

  function decorate(node) {
    if (!on() || !node || !node.querySelectorAll) return;
    const added = [];
    SCREENS.forEach((s) => {
      const els = Array.prototype.slice.call(node.querySelectorAll(s.sel));
      if (node.matches && node.matches(s.sel)) els.push(node);
      els.forEach((el) => {
        if (el._ipxDone) return;
        el._ipxDone = true;
        try { s.add(el).forEach((x) => added.push(x)); } catch (e) { console.warn('[item-photos]', s.sel, e); }
      });
    });
    fill(added);
  }
  /** After a photo is added or removed: every square on screen looks again. */
  function refresh() {
    maps = null; reading = null;
    fill(Array.prototype.slice.call(doc.querySelectorAll('.ipx')).filter((s) => s._ipx));
  }
  api.decorate = decorate;
  api.refresh = refresh;
  // A batch saves one photo a second: read again once, when the last sheet that saves photos is closed.
  let later = null;
  function refreshLater() {
    clearTimeout(later);
    later = setTimeout(() => { if (doc.querySelector('.prl-bg')) refreshLater(); else refresh(); }, 700);
  }
  w.addEventListener('nbd:item-photos-changed', refreshLater);
  // Runs before the browser paints, so a row is never seen without its square.
  new MutationObserver((list) => {
    list.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1 && !(n.classList && n.classList.contains('ipx'))) decorate(n); }));
  }).observe(doc.body, { childList: true, subtree: true });
  decorate(doc.body);
})();
