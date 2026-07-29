# Phoenix Driving Sim — City Roadmap

The entire Phoenix metro, broken into buildable sections. Each district gets the same treatment as the Downtown Core: real OSM data via `npm run fetch-city` (adjust BBOX in `scripts/fetch-osm.mjs`), lane graph, signals, buildings, props, traffic, peds, cyclists.

Legend: `[x]` done · `[ ]` not started · `[~]` partial/stub

## Districts

### 1. Downtown Core — Central & Van Buren (Fillmore→Jackson, 1st Ave→3rd St)
- [x] OSM fetch + lane graph + signal clusters
- [x] Roads, lane markings, crosswalks, light-rail tracks
- [x] Extruded buildings (Phoenix palette) + sanitized footprints
- [x] Palms, cobra streetlights, live mast-arm traffic signals
- [x] Player car + chase/cockpit/cinematic cameras
- [x] Traffic AI (signal obedience, car following, lane graph routing)
- [x] Pedestrians (sidewalks, signal-aware crossings) + cyclists
- [x] HUD, minimap, engine audio
- [x] Valley Metro light-rail train on the real rail ways (Washington/Jefferson couplet), with station dwells + end-of-line reversal
- [x] Chase Field + Footprint Center landmark detailing (Chase: tan walls + white roof arc; arena: white dome + Suns-purple rim band, matched by OSM name)
- [x] One-way pair tuning (Washington/Jefferson couplet; verified all lanes flow correct compass directions + green-wave signal progression at the 25 mph limit: 8/8 and 6/6 greens)

### 2. Roosevelt Row (arts district, Roosevelt St corridor)
- [x] Map data + murals/procedural facade art (second district fetch, Fillmore→McDowell; ways stitched across the seam — 33 lanes continuous; 22 procedural Southwest-style murals on street-facing walls)
- [ ] Narrower streets, parallel-parked cars
- [ ] First Friday crowd density mode

### 3. Warehouse District (south of Jackson)
- [ ] Low-rise warehouses, loading docks
- [ ] Freight trucks in traffic mix
- [ ] Rail spur crossings

### 4. Midtown / Central Corridor (Van Buren→Camelback)
- [ ] Extended Central Ave, taller towers
- [ ] Light-rail stations + train
- [ ] Bus-only lanes

### 5. Capitol District (17th Ave & Washington)
- [ ] State Capitol + government buildings
- [ ] Wesley Bolin Plaza memorials

### 6. Uptown (Central & Camelback)
- [ ] Camelback Rd signalized arterials (6-lane)
- [ ] Uptown Plaza shopping area

### 7. Arcadia (Camelback Mtn views)
- [ ] Camelback Mountain backdrop mesh
- [ ] Canal paths (Arizona Canal) + cyclists
- [ ] Citrus groves / ranch homes

### 8. Old Town Scottsdale
- [ ] Pedestrian-heavy core, golf carts
- [ ] Scottsdale Rd + Camelback corridor
- [ ] Night lighting mode

### 9. Tempe / ASU
- [ ] Mill Ave district, Tempe Town Lake + bridges
- [ ] ASU campus buildings, heavy ped/cyclist density
- [ ] Streetcar loop

### 10. Sky Harbor area
- [ ] PHX airport perimeter, terminals (low detail)
- [ ] Planes on approach (ambient)
- [ ] SR-143 / Washington interchange

### 11. Camelback Corridor (24th St & Camelback)
- [ ] Biltmore area, Esplanade towers
- [ ] Piestewa Peak backdrop

### 12. Freeways (ambient, non-drivable first pass)
- [ ] I-10 / SR-51 / Loop 202 ribbons + elevated segments
- [ ] Fast ambient freeway traffic
- [ ] Stack interchange landmark

## Cross-cutting systems

### Traffic & AI
- [x] Lane-graph routing + signal obedience + car following
- [x] Lane changes + turn signals (adjacent-lane drift with clearance check; amber corner blinkers)
- [x] Left-turn yields at intersections (turn classified via lane-geometry cross product; creep to junction + wait for oncoming gap)
- [x] Emergency vehicles (PHX PD units, strobing light bar, wail siren, traffic pulls right + slows)
- [x] Rush-hour density schedule (car count follows the clock; cars retire/reappear only out of sight)

### Signals
- [x] NS/EW phasing with yellow + all-red, per-cluster offsets
- [x] Real-world phasing from OSM `crossing:signals` / turn lanes (left-arrow lamps + protected phases only on approaches with a real left-turn lane — 7 both-axis, 34 one-axis, 10 permissive-only; audible beacons only near OSM signalized crossings, 41/51 clusters)
- [x] Leading pedestrian intervals (walk comes on ~3s early, late-yellow)
- [x] Flashing-yellow left turns (PHX style; lead arrow -> permissive flash, arrow lamps on heads, AI uses the arrow)

### Pedestrians & Cyclists
- [x] Sidewalk walking + signal-aware crossings
- [x] Jaywalking (mid-block crossings; peds hesitate or dash on player near-miss)
- [x] Protected bike-lane rendering (green paint from OSM cycleway tags)
- [x] Scooter share riders downtown (standing e-scooters, downtown lanes only)

### Player vehicle
- [x] Arcade physics, collisions, handbrake
- [x] Multiple selectable cars (V cycles Coupe/Sedan/Pickup with distinct speed/accel/steering/bodies; HUD shows current car)
- [x] Traffic citations / wanted system (witnessed speeding/crashes raise stars; police pursue via chase routing; caught = citation, stars decay when clean)
- [x] Controller support (Gamepad API: left stick steer, RT/LT throttle/brake, A handbrake, Y cycles car)

### Environment & atmosphere
- [x] Golden-hour Phoenix look, haze
- [x] Day/night cycle + streetlight/headlight pools (T cycles time-lapse; HUD clock)
- [x] Heat-haze shimmer effect (EffectComposer shader pass; horizon-band wobble peaking early afternoon, suppressed at night/during haboob)
- [x] Monsoon dust-storm (haboob) weather event (random ~40s events: dust wall particles, orange fog, dimmed sun, wind audio, HUD warning)
- [x] Distant mountain silhouettes (South Mountain, Piestewa, Camelback)

### Audio
- [x] Procedural engine hum
- [x] City ambience (birds, distant traffic, wind)
- [x] Signal crossing beeps (PHX audible signals: chirp/cuckoo, positional)
- [x] Tire/skid audio + collision thud

### Tech / infra
- [x] OSM Overpass pipeline → cached JSON
- [~] Multi-district streaming (multi-district pipeline done: per-district fetches + raw merge with seam stitching; runtime load/unload as you drive deferred until 3+ districts make it worthwhile)
- [x] Minimap traffic dots (cars + trains)
- [x] Save/replay drives (always recording last 3 min at 15 Hz; R replays the last 45 s as a translucent ghost, loops)
