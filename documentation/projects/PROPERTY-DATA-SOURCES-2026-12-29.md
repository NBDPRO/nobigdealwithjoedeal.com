# Property data sources: what each one allows (2026-12-29)

For "Property facts" on a customer card (flag `propertyFacts`, off). Joe works in Hamilton, Butler, Warren and
Clermont counties (Ohio) and Kenton, Campbell and Boone (Kentucky).

Rule used: **use** = its own official page or metadata clearly lets anyone use it and nothing there forbids a business
or keeping a copy. **Ask first** = official terms are silent, partial or could not be read. Nothing is built on an
"ask first" source. No source is scraped.

Read on 2026-12-29 through a page reader that gives short quotes; the build machine cannot reach these hosts itself.
Check a page again before relying on its exact words.

| Source | Verdict | Key / cost |
|---|---|---|
| FEMA National Flood Hazard Layer | **Use** | none / free |
| City of Cincinnati building permits | **Use** (but it cannot show roof permits) | none / free |
| OpenFEMA disaster declarations | **Use**, with its notice | none / free |
| Census geocoder (point to county) | **Use**, with its notice | none / free |
| Census ACS | Ask first (needs a key, so an account) | free key |
| Ohio statewide parcels (OGRIP) | Ask first (likely fine; lot size only) | none / free |
| CAGIS / Hamilton County parcels | Ask first (likely fine) | none / free |
| Hamilton County Auditor site | Ask first | free download, terms not stated |
| Butler County | Ask first | not stated |
| Warren County | Ask first | not stated |
| Clermont County | Ask first | not stated |
| Boone County PVA / GIS | Ask first | paid subscription exists |
| LINK-GIS (Kenton, Campbell) | Ask first (likely paid and licensed) | fee schedule on request |

## Use

**FEMA National Flood Hazard Layer.** Official: [service guide](https://hazards.fema.gov/femaportal/resources/flood_map_svc.htm),
[data.gov record](https://catalog.data.gov/dataset/national-flood-hazard-layer).
- Allows: licence on the record is "government-works" (a U.S. government work), access "public", no rights statement.
  The guide documents the REST service: "This service supports mapping, data, and query requests." Zones are layer 28.
- Forbids: nothing on use or keeping a copy. Preliminary and pending layers must not be used to rate insurance; we read
  the effective layer only. An older guide says the maps are not a legal determination, so the card never says so.
- Note: the host's robots file turns crawlers away from the REST pages. We do not crawl; one documented query per tap.

**City of Cincinnati building permits.** Official: [dataset](https://data.cincinnati-oh.gov/Thriving-Neighborhoods/Cincinnati-Building-Permits/uhjb-xac9),
[metadata](https://data.cincinnati-oh.gov/api/views/uhjb-xac9.json).
- Allows: licence "Public Domain" (`PUBLIC_DOMAIN`), attribution "City of Cincinnati". Permits applied for since 2010.
- Forbids: nothing stated.
- **It cannot answer "last roof permit".** Grouping every row by its kind gives 242 combinations and none mentions
  roofs; the kinds are Repair, Alteration, Addition, New Building, HVAC and so on. The city also
  [needs no permit](https://www.cincinnati-oh.gov/buildings/permit-guide/do-i-need-a-permit/) for one- to three-family
  "roof coverings (no more than two layers of roofing material)". The card therefore shows the last repair, alteration or
  addition permit and says it may not be the roof.

**OpenFEMA disaster declarations.** Official: [terms](https://www.fema.gov/about/openfema/terms-conditions),
[developer page](https://fema.gov/about/openfema/developer-resources), [fields](https://fema.gov/es/node/694461).
- Allows: free, no registration. "Data accessed through FEMA's API does not include controls over its end use."
- Requires: say the product uses the API and is not endorsed by FEMA; cite the endpoint, version and date read.
- Forbids: changing the data and still calling it FEMA's; saying or implying endorsement.

**Census geocoder.** Official: [API guide](https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html),
[API terms](https://census.gov/data/developers/terms-of-service.html).
- Allows: services that "search, display, analyze" the data; no key. Requires the "not endorsed or certified" notice.
- Forbids: using the data to identify a person; using the bureau's name to imply endorsement.
- Not used by this card. The storm record (separate branch, flag `stormAlertExtras`) uses it.

## Ask first

**Census ACS.** Same terms, but the API says "A valid key must be included with each data API request"
([notice](https://api.census.gov/data/invalid_key.html)). It describes a tract, not a house, so it adds little here.

**Ohio statewide parcels (OGRIP).** Official: [item](https://www.arcgis.com/home/item.html?id=26ab5fad8d5d4258a7492a14de83bc0e).
Its terms: "The State of Ohio's geospatial data are available for public use at the user's own risk", with no warranty.
Business use and keeping copies are not mentioned. The fields are lot area, land use, addresses and an export date:
no year built, building size or sale. One email to OGRIP would settle it, for lot size in all four Ohio counties.

**CAGIS / Hamilton County parcels.** Official: [open data hub](https://data-cagisportal.opendata.arcgis.com/),
[quarterly files](https://cagis.org/Opendata/Quarterly_GIS_Data/), [map and data services](https://cagismaps.hamilton-co.org/cagisportal/mapdata).
The city portal's [entry for it](https://data.cincinnati-oh.gov/dataset/Hamilton-County-Parcel-Polygons/g24g-2pi5) says
"Public Domain", but that entry dates from 2018 and only links out; the hub's own licence text did not load, and CAGIS
says some of its services carry fees. The field list has sale date and values, and owner names we would have to drop. No
year built. Best candidate for "last sale" in Hamilton County. Contact on the page: CAGIS Application Support.

**Hamilton County Auditor.** [FAQ](https://hcauditor.org/faq.asp): offers a downloadable tax file; no terms of use,
business-use or automated-access rule found. The site itself must not be scraped. Ask about the file.

**Butler County.** [Map request form](https://cms3.revize.com/revize/butlercountyauditor/Documents/Real%20Estate/GIS%20Maps/2024_GISMap_Request_Form_p.pdf):
"as is", "Use it at your own risk". No licence, and no word on business use or copies.

**Warren County.** [Order form](https://warrencountyohio.gov/WarrenGIS/doc/Products/CustomOrderForm.pdf): "provided AS IS"
and an "I have agreed to the terms" box whose terms are not shown.

**Clermont County.** [Downloads](https://gis.clermontcountyohio.gov/downloads): "for use only as a graphical representation",
and a box to accept a disclaimer and copyright notice before a download. Accepting that is Joe's to do.

**Boone County.** [PVA terms](https://boonepva.ky.gov/terms-and-conditions/): no warranty; detailed data is a paid
subscription with its own terms. Business use not addressed.

**LINK-GIS (Kenton, Campbell).** [Brochure](https://pendletoncounty.ky.gov/Government/Documents/LinkGISBrochure.pdf): order
forms and a fee schedule. Kentucky's [standard PVA licence](https://revenue.ky.gov/PVANetwork/PVA%20Forms/PVAGISProductLicenseAgreement.pdf)
covers the licensee only, bars resale and copies to others, and can require destroying the layer after one project.
Expect a contract and a fee; showing it to other companies in the CRM would likely break it.

## What was built

FEMA flood zone at the customer's map pin, and City of Cincinnati permits, on a tap. Year built, building size, lot and
last sale read "Outside coverage for now". Owner names are not requested, read, kept or shown anywhere. No map layer.

Code: `functions/property-facts.js`, `functions/property-facts-logic.js`, `docs/pro/js/property-facts.js`.
Test: `tests/property-facts-2026-12-29.test.js`.
