// Fetches OpenStreetMap data for downtown Phoenix via Overpass API (no key needed)
// and normalizes it into src/assets/city/downtown-core.json (local meter coordinates).
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Districts share one ORIGIN so coordinates are consistent across files,
// and adjacent bboxes overlap slightly so way chains stitch at the seam.
const DISTRICTS = {
  // Downtown Phoenix: Fillmore St (N) -> Jackson St (S), 1st Ave (W) -> 3rd St (E)
  'downtown-core': { south: 33.4448, west: -112.0789, north: 33.4577, east: -112.0635 },
  // Roosevelt Row arts district: Fillmore (S, overlap) -> McDowell Rd (N)
  'roosevelt-row': { south: 33.4565, west: -112.0789, north: 33.4642, east: -112.0635 },
  // Warehouse district: Grant St (S) -> Van Buren (N, overlap into core)
  'warehouse': { south: 33.4385, west: -112.0789, north: 33.4485, east: -112.0635 },
  // Midtown / Central Corridor: McDowell (S, overlap) -> Camelback Rd (N)
  'midtown': { south: 33.4628, west: -112.0789, north: 33.5035, east: -112.0635 },
  // Heritage Square & east downtown: 3rd St (W, overlap) -> 7th St (E)
  'heritage': { south: 33.4448, west: -112.0642, north: 33.4577, east: -112.0540 },
  // Capitol District: 1st Ave (E, overlap) -> 19th Ave (W), Jackson -> Fillmore
  'capitol': { south: 33.4420, west: -112.0995, north: 33.4550, east: -112.0789 },
  // Uptown: Camelback Rd (S, overlap) -> Bethany Home (N), 7th Ave -> 7th St
  'uptown': { south: 33.5015, west: -112.0820, north: 33.5270, east: -112.0590 },
  // Arcadia: 7th St (W, overlap) -> 52nd St, Indian School -> Lincoln
  'arcadia': { south: 33.4880, west: -112.0540, north: 33.5350, east: -111.9850 },
  // Scottsdale: 56th St (W, overlap Arcadia) -> 75th St, Osborn -> Indian Bend
  'scottsdale': { south: 33.4820, west: -111.9850, north: 33.5180, east: -111.9050 },
  // Tempe / ASU: Priest Dr (W) -> Rural Rd (E), Broadway (S) -> Salt River / Town Lake (N)
  'tempe': { south: 33.4040, west: -111.9660, north: 33.4368, east: -111.9160 },
  // Camelback Corridor: 7th St (W) -> 44th St (E), Highland (S) -> Lincoln (N).
  // Esplanade & Biltmore area; overlaps arcadia heavily (merge dedups by id).
  'camelback-corridor': { south: 33.5015, west: -112.0540, north: 33.5310, east: -111.9850 },
  // Phoenix Mountains Preserve: Lincoln / SRP canal (S, overlap uptown) ->
  // Sweetwater Ave (N), 32nd St (W) -> Tatum (E); Piestewa + Dreamy Draw trails
  'preserve': { south: 33.5260, west: -112.0500, north: 33.5750, east: -111.9950 },
  // South Mountain Park: foothills + park entrance (Baseline/7th Ave S ->
  // the ridge's north foot). The ridge itself stays south of the bbox so
  // Summit Rd and the trails never clip into the 3D peaks.
  'south-mountain': { south: 33.3500, west: -112.1000, north: 33.3820, east: -112.0080 },
  // Freeway corridor: I-10 (Papago/Maricopa), I-17 (Black Canyon) with The
  // Stack, SR-51 (Piestewa), Loop 202 (Red Mountain), SR-143 (Hohokam).
  // Uses a motorway-focused query (arterials only, no buildings).
  'freeways': { south: 33.4050, west: -112.1400, north: 33.5700, east: -111.9700 },
  // Phoenix Sky Harbor: 16th St (W) -> 44th St (E), Salt River bank (S) ->
  // Loop 202 / Washington-Jefferson (N). Adds aeroway runways/taxiways/
  // aprons + the control tower to the standard query.
  'sky-harbor': { south: 33.4200, west: -112.0550, north: 33.4440, east: -111.9750 },
};
const DISTRICT = globalThis.process.argv[2] || 'downtown-core';
const BBOX = DISTRICTS[DISTRICT];
if (!BBOX) {
  console.error(`Unknown district "${DISTRICT}". Known: ${Object.keys(DISTRICTS).join(', ')}`);
  globalThis.process.exit(1);
}
const OUT = join(__dirname, `../src/assets/city/${DISTRICT}.json`);

// Origin: Central Ave & Van Buren St
const ORIGIN = { lat: 33.4514, lon: -112.074 };

const QUERY =
  DISTRICT === 'freeways'
    ? `
[out:json][timeout:120][bbox:${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link)$"];
  node["highway"="traffic_signals"];
  node["highway"="crossing"];
);
out body;
>;
out skel qt;
`
    : `
[out:json][timeout:120][bbox:${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}];
(
  way["highway"];
  way["building"];
  way["railway"~"^(light_rail|rail|tram|monorail)$"];
  way["waterway"="canal"];
  way["natural"="water"];
  node["highway"="traffic_signals"];
  node["highway"="crossing"];
  node["railway"~"^(station|halt|tram_stop)$"];
  ${DISTRICT === 'sky-harbor' ? `
  way["aeroway"~"^(runway|taxiway|apron|hangar)$"];
  node["aeroway"~"^(tower|control_tower)$"];` : ''}
);
out body;
>;
out skel qt;
`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180);
const toLocal = (lat, lon) => [
  Math.round((lon - ORIGIN.lon) * M_PER_DEG_LON * 10) / 10,
  Math.round(-(lat - ORIGIN.lat) * M_PER_DEG_LAT * 10) / 10,
];

function parseMaxspeed(raw, kind) {
  if (raw) {
    const m = /(\d+)/.exec(raw);
    if (m) {
      const v = parseInt(m[1], 10);
      return /km/.test(raw) ? v / 3.6 : v * 0.44704; // mph default in US
    }
  }
  switch (kind) {
    case 'motorway': return 29.1; // 65 mph
    case 'trunk': return 24.6;    // 55 mph
    case 'motorway_link':
    case 'trunk_link': return 13.4; // ramps ~30 mph
    case 'primary': return 15.6;
    case 'secondary': return 13.4;
    case 'tertiary': return 11.2;
    case 'residential':
    case 'unclassified': return 11.2;
    default: return 6.7;
  }
}

function defaultHeight(type, id) {
  // Deterministic pseudo-random from id so re-fetches are stable
  const h = Math.abs(Math.sin(id * 12.9898) * 43758.5453) % 1;
  switch (type) {
    case 'office': case 'commercial': return 14 + h * 30;
    case 'apartments': case 'residential': return 9 + h * 12;
    case 'hotel': return 20 + h * 35;
    case 'parking': return 8 + h * 6;
    case 'church': case 'civic': return 10 + h * 8;
    default: return 8 + h * 18;
  }
}

const HEADERS = {
  'Content-Type': 'application/x-www-form-urlencoded',
  'Accept': 'application/json',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tryEndpoint(ep) {
  // Try POST first, then GET (some mirrors reject one or the other)
  try {
    const res = await fetch(ep, { method: 'POST', headers: HEADERS, body: 'data=' + encodeURIComponent(QUERY) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    console.error(`  POST failed: ${e.message}`);
    const res = await fetch(`${ep}?data=${encodeURIComponent(QUERY)}`, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }
}

async function fetchOSM() {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    for (const ep of ENDPOINTS) {
      console.log(`Querying ${ep} (attempt ${attempt}) ...`);
      try {
        return await tryEndpoint(ep);
      } catch (e) {
        lastErr = e;
        console.error(`  failed: ${e.message}`);
      }
    }
    if (attempt < 3) await sleep(8000 * attempt);
  }
  throw lastErr;
}

const SKIP_HIGHWAY = new Set(['footway', 'path', 'steps', 'pedestrian', 'construction', 'proposed', 'cycleway', 'bridleway', 'corridor', 'elevator']);
// The preserve + south-mountain fetches keep hiking trails: they become
// the scenic drives.
if (DISTRICT === 'preserve' || DISTRICT === 'south-mountain')
  SKIP_HIGHWAY.delete('path');

function process(data) {
  const nodes = new Map();
  for (const el of data.elements) {
    if (el.type === 'node') nodes.set(el.id, el);
  }

  const roads = [];
  const buildings = [];
  const rail = [];
  const signals = [];
  const crossings = [];
  const stops = [];
  const canals = [];
  const water = [];
  const aeroways = [];
  const towers = [];

  for (const el of data.elements) {
    const tags = el.tags || {};

    if (el.type === 'node') {
      if (tags.highway === 'traffic_signals') {
        const [x, z] = toLocal(el.lat, el.lon);
        signals.push({ id: el.id, x, z });
      } else if (tags.highway === 'crossing') {
        const [x, z] = toLocal(el.lat, el.lon);
        crossings.push({ id: el.id, x, z, signalized: tags['crossing:signals'] === 'yes' });
      } else if (tags.railway === 'station' || tags.railway === 'halt' || tags.railway === 'tram_stop') {
        const [x, z] = toLocal(el.lat, el.lon);
        stops.push({ id: el.id, x, z, name: tags.name || null });
      } else if (tags.aeroway === 'tower' || tags.aeroway === 'control_tower') {
        const [x, z] = toLocal(el.lat, el.lon);
        towers.push({ id: el.id, x, z, height: parseFloat(tags.height) || null });
      }
      continue;
    }
    if (el.type !== 'way') continue;

    const pts = el.nodes.filter((id) => nodes.has(id)).map((id) => {
      const n = nodes.get(id);
      return toLocal(n.lat, n.lon);
    });
    if (pts.length < 2) continue;

    if (tags.highway) {
      if (SKIP_HIGHWAY.has(tags.highway)) continue;
      let oneway = 0;
      if (tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout') oneway = 1;
      else if (tags.oneway === '-1') oneway = -1;
      const lanes = tags.lanes ? parseInt(tags.lanes, 10) || null : null;
      const cycleway = tags.cycleway || tags['cycleway:both'] || tags['cycleway:right'] || tags['cycleway:left'] || null;
      roads.push({
        id: el.id,
        name: tags.name || null,
        kind: tags.highway,
        oneway,
        lanes,
        cycleway,
        turnLanes: tags['turn:lanes'] || null,
        turnLanesForward: tags['turn:lanes:forward'] || null,
        turnLanesBackward: tags['turn:lanes:backward'] || null,
        maxspeed: parseMaxspeed(tags.maxspeed, tags.highway),
        layer: tags.layer ? parseInt(tags.layer, 10) || 0 : 0,
        nodeIds: el.nodes,
        points: pts,
      });
    } else if (tags.building) {
      if (pts.length < 4) continue;
      let height = parseFloat(tags.height);
      if (!height && tags['building:levels']) height = parseFloat(tags['building:levels']) * 3.2;
      if (!height || !isFinite(height)) height = defaultHeight(tags.building, el.id);
      // Drop closing duplicate point for footprint ring
      const fp = pts.slice(0, -1);
      if (fp.length < 3) continue;
      buildings.push({
        id: el.id,
        name: tags.name || null,
        type: tags.building,
        height: Math.round(Math.min(height, 200) * 10) / 10,
        footprint: fp,
      });
    } else if (tags.railway === 'light_rail' || tags.railway === 'rail' || tags.railway === 'tram' || tags.railway === 'monorail') {
      rail.push({ id: el.id, points: pts, kind: tags.railway });
    } else if (tags.aeroway && tags.aeroway !== 'tower' && tags.aeroway !== 'control_tower') {
      aeroways.push({
        id: el.id,
        kind: tags.aeroway,
        ref: tags.ref || tags.name || null,
        width: parseFloat(tags.width) || null,
        closed: el.nodes.length > 2 && el.nodes[0] === el.nodes[el.nodes.length - 1],
        nodeIds: el.nodes,
        points: pts,
      });
    } else if (tags.waterway === 'canal') {
      canals.push({ id: el.id, name: tags.name || null, points: pts });
    } else if (tags.natural === 'water') {
      water.push({ id: el.id, name: tags.name || null, points: pts });
    }
  }

  return {
    meta: {
      origin: ORIGIN,
      bbox: BBOX,
      generatedAt: new Date().toISOString(),
      counts: { roads: roads.length, buildings: buildings.length, signals: signals.length, crossings: crossings.length, rail: rail.length, stops: stops.length, canals: canals.length, water: water.length, aeroways: aeroways.length, towers: towers.length },
    },
    roads,
    buildings,
    signals,
    crossings,
    rail,
    stops,
    canals,
    water,
    aeroways,
    towers,
  };
}

const data = await fetchOSM();
const model = process(data);
model.meta.district = DISTRICT;
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(model));
console.log('Wrote', OUT);
console.log('Counts:', JSON.stringify(model.meta.counts));
