import { playerState } from "../vehicle/PlayerCar";

/** Wanted/citation state: offenses near police units raise the level,
 *  clean driving decays it, getting caught issues a citation. */
export const wanted = {
  /** 0-3 stars */
  level: 0,
  offenseCooldown: 0,
  decayT: 28,
  citationCooldown: 0,
  /** performance.now() of the last citation (HUD flash) */
  citationAt: -1e9,
  /** citations served this session */
  citations: 0,
};

// debug/verification aid
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__wanted = wanted;

const SPEEDING_MPH = 38;
const WITNESS_RANGE = 70; // a unit must be this close to see the offense
const CATCH_RANGE = 9;
const DECAY_S = 28;

/**
 * Advance the wanted state. `nearestUnit` = distance to the closest police
 * unit this frame (Infinity if none nearby).
 */
export function updateWanted(
  dt: number,
  nearestUnit: number,
  pursuing: boolean,
) {
  const mph = Math.abs(playerState.speed) * 2.23694;

  // witnessed offenses
  if (wanted.offenseCooldown > 0) wanted.offenseCooldown -= dt;
  else if (nearestUnit < WITNESS_RANGE) {
    if (mph > SPEEDING_MPH || playerState.crashed) {
      wanted.level = Math.min(3, wanted.level + 1);
      wanted.offenseCooldown = 4;
      wanted.decayT = DECAY_S;
    }
  }

  // cool off (but not while a unit is on your tail)
  if (wanted.level > 0 && !pursuing) {
    wanted.decayT -= dt;
    if (wanted.decayT <= 0) {
      wanted.level--;
      wanted.decayT = DECAY_S;
    }
  }

  // caught: citation issued, one star cleared
  if (wanted.citationCooldown > 0) wanted.citationCooldown -= dt;
  else if (wanted.level > 0 && nearestUnit < CATCH_RANGE) {
    wanted.citationAt = performance.now();
    wanted.citationCooldown = 12;
    wanted.citations++;
    wanted.level = Math.max(0, wanted.level - 1);
    wanted.decayT = DECAY_S;
  }
}
