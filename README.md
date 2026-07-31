# Phoenix Driving Sim

A browser-based driving simulation of Downtown Phoenix, Arizona — real streets, buildings, and traffic signals from OpenStreetMap, with live traffic, pedestrians, cyclists, and switchable cameras.

![stack](https://img.shields.io/badge/stack-Vite%20%2B%20React%20%2B%20React%20Three%20Fiber-orange)

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

## Controls

| Key | Action |
| --- | --- |
| `W` / `S` | throttle / brake-reverse |
| `A` / `D` | steer |
| `Space` | handbrake |
| `C` | cycle camera (chase → cockpit → cinematic) |
| `M` | engine sound on/off |

## The city

The build now spans several merged districts: the **Downtown Core** (Fillmore → Jackson, 1st Ave → 3rd St), **Scottsdale** (Old Town, Scottsdale Stadium), **Arcadia/Camelback**, and **Tempe / ASU** — Mill Ave, Rio Salado, the full campus grid, Tempe Town Lake (with the Mill Ave and light-rail bridges), Tempe Butte ("A" Mountain), Grady Gammage Auditorium, Mullett Arena, and the Tempe Streetcar loop — plus the **Phoenix Mountains Preserve**: the Piestewa Peak and Dreamy Draw trail network (Summit 302, Circumference, and friends) converted into drivable dirt scenic routes beneath a shaded 3D Piestewa cone at the true summit coordinates. South of the city, **South Mountain Park** brings the Holbert/National trail network as saguaro-lined dirt drives under a three-lobe ridge carrying the iconic TV-mast cluster — its red obstruction beacons pulse over the night skyline. The **freeway network** ties it all together: I-10 (Papago/Maricopa), I-17 (Black Canyon) with The Stack interchange, SR-51, Loop 202 and SR-143 — drivable 65-mph carriageways with white lane dashes, concrete median barriers, guardrails, overhead sign gantries, and 250+ ramps onto the surface grid. Map data is real OpenStreetMap data fetched via the Overpass API — road geometry, lane counts, one-ways, traffic signals, building footprints and heights, cycle lanes, canals, rail and streetcar tracks.

To re-fetch or change the area, edit `BBOX`/`ORIGIN` in `scripts/fetch-osm.mjs` and run:

```bash
npm run fetch-city
```

The rest of the metro is mapped out as a section-by-section roadmap in [`todo.md`](./todo.md).

## How it works

- `scripts/fetch-osm.mjs` — Overpass query → normalized city JSON (local meters)
- `src/world/cityModel.ts` — JSON → lane graph, sidewalks, signal clusters, junctions, collision grid
- `src/world/` — roads/markings, extruded buildings, palms, streetlights, mast-arm signals, sky/lighting
- `src/vehicle/` — arcade car physics (building collision via circle-vs-polygon), 3 cameras
- `src/traffic/` — shared path-following agent (`agent.ts`): pure-pursuit steering, signal obedience, lead-vehicle following; used by cars and cyclists; pedestrians walk sidewalks and cross on walk signals
- `src/ui/HUD.tsx` — speedo, live minimap, controls
