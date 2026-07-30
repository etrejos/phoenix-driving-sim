# Features

Lightweight inventory of what's in the sim. Two views: what a player sees, and what a developer has for building/debugging. Keep this updated as things land.

## User features

### Driving
- **Arcade driving model** — throttle/brake/steer, handbrake (Space), drift, collision with buildings (speed-based camera shake + thud)
- **Three selectable cars** (V) — Coupe (fast/sharp), Sedan (balanced), Pickup (slow/tall); distinct speed, accel, steering, grip, body
- **Cameras** (C) — chase, cockpit, cinematic orbit
- **Controller support** — left stick steer, RT/LT throttle/brake, A handbrake, Y cycle car
- **Drive replay** (R) — last 45 s replayed as a translucent ghost while you keep driving

### The city
- **Real downtown Phoenix** — streets, blocks, and building footprints from OpenStreetMap
- **Day/night cycle** (T cycles speed: real-time / time-lapse / paused) — HUD clock, streetlights and headlights at night, light-rail crossing bells
- **Heat-haze shimmer** — afternoon refraction wobble near the horizon
- **Monsoon haboob events** — random dust storms: dust wall, orange fog, dimmed sun, wind audio, HUD warning
- **Desert scenery** — palm trees, mountains (South Mountain, Piestewa, Camelback), golden-hour look
- **Landmarks** — Chase Field (tan walls + white retractable-roof arc) and Mortgage Matchup Center (silver walls, white dome, Suns-purple rim band)
- **Roosevelt Row arts district** — the city continues north past Fillmore to McDowell Rd: same streets/signals/traffic, plus procedural Southwest-style murals on corridor walls and the Roosevelt cycle track
- **Curb parking** — side streets in Roosevelt Row are lined with parallel-parked cars you can crash into
- **First Friday mode** (F) — the Roosevelt Row art walk: crowds spill onto the corridor sidewalks, strolling slow and stopping to look at the murals
- **Warehouse district** — south of Jackson: low-rise corrugated warehouses with loading-dock aprons, box freight trucks in the traffic mix, and the Union Pacific rail spur with crossbuck crossings
- **Midtown / Central Corridor** — Central Ave runs ~5 mi to Camelback Rd with mid-rise towers; light rail serves real Valley Metro stations (platforms + canopies) where trains dwell
- **Heritage Square** — downtown extends east to 7th St: historic brick houses with gabled roofs, and an always-on museum plaza event with vendor tents and a wandering crowd
- **Capitol District** — west to 19th Ave: the government campus (Capitol, Senate, House, courts), the Capitol's copper dome, and the Wesley Bolin Plaza memorials (USS Arizona anchor + gun barrel, obelisks, flags)
- **Uptown** — Central Ave continues north past Camelback Rd (6-lane signalized arterial): Uptown Plaza retail row + 1950s pylon sign, light rail runs on to the Camelback/Central station
- **Arcadia** — east to 52nd St: citrus orchard rows on big ranch lots, the Arizona Canal (bank + water ribbons) with trail cyclists shuttling the bank, and a close-up Camelback Mountain backdrop (two-hump profile, fog-immune)
- **Old Town Scottsdale** — Camelback corridor continues to 75th St; golf carts putter the Main St pedestrian core, and at night the district lights up: neon storefront signs + string lights over Main St

### Traffic & signals
- **Ambient traffic** with lane changes, turn signals, car-following, rush-hour density waves
- **Signalized intersections** — PHX-style lead green arrows, then flashing-yellow permissive lefts, all-red clearance, light-rail preemption
- **Green-wave couplet** — Washington (westbound) and Jefferson (eastbound) signals are timed for progression at the 25 mph limit: catch one green, catch them all
- **Left turns** — AI goes on the green arrow without yielding; on flashing yellow it creeps into the junction and gaps oncoming traffic
- **Real-world phasing** — left-arrow lamps and protected phases only where OSM shows a left-turn lane; minor-street approaches are permissive-only. Audible crossing beacons only where OSM marks signalized crossings
- **Emergency vehicles** — police units with strobes + two-tone sirens; traffic pulls right and stops
- **Valley Metro light rail** — trains on Washington/Jefferson with crossing bells and preemption
- **Bus-only lanes** — Midtown Central Ave curb lanes are bus-only: traffic keeps out, Valley Metro buses (white + teal) run the corridor
- **Cyclists + scooters** — protected green bike lanes from OSM tags, downtown e-scooters
- **Pedestrians** — sidewalk walking, signal-aware crossings (with PHX chirp/cuckoo audible beacons), jaywalking with near-miss dash/hesitate

### Wanted system
- **Stars (0–3)** — witnessed speeding (>38 mph) or crashing near a police unit raises your wanted level
- **Pursuit** — wanted units route toward you, drive faster, and slow to corner tight; get caught = **citation −$250** and a star cleared; drive clean to cool off

### Audio
- Procedural engine hum, tire/skid, collision thud
- City ambience (birds, distant traffic, wind), police sirens, signal beacons, crossing bells
- M toggles all sound

### HUD
- Speedometer, clock, minimap (roads + traffic dots + trains), current car, camera mode
- **Street-name readout** — current street + nearest cross street, updates as you drive (heading-aware at intersections)
- Wanted stars, citation flash, haboob warning, replay indicator, control hints

## Developer features

### Debug handles (window globals)
- `__player` — pos/heading/vel/speed; teleport via `pos.set(x, 0, z)` (heading 0 = north/+z)
- `__city` — lanes, clusters (signal events), buildings, lane graph
- `__traffic` — ambient car dots, left-turn counters
- `__emergency` / `__units` — police unit positions + full agent internals
- `__bikes`, `__weather` (haboob state), `__wanted` (stars/citations), `__replay` (recorder buffer), `__daynight` (clock), `__signals` (signal clock; set `.t` to jump the cycle)

### Conventions
- Vehicle model front = local **+z**; world forward = `(sin heading, cos heading)`
- `dayNight.t` = hour of day 0–24 (not a 0–1 fraction)
- `isBlocked(x, z, margin)` takes a horizontal margin; height-aware occlusion = `occludedBelow(x, z, y, margin)`

### Tooling
- **OSM pipeline** — `scripts/fetch-osm.mjs` (Overpass → cached JSON in `src/data/`), city graph built in `src/world/cityModel.ts`
- **Verification loop** — Playwright MCP: teleport player, force states via window handles, sample counters over time, screenshot
- `npx tsc --noEmit` + `npm run build` as gates
