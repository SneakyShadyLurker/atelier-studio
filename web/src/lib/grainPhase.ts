/** One turn of the light in styles/grain.module.css (--cadence-loop times 9). */
const TURN_MS = 14_400;

/**
 * Where the shared grain clock stands, as a negative animation delay. Every
 * field reads it once at mount, so a finished tile's grain carries on from the
 * frame its loading tile was showing.
 */
export function grainPhase(): string {
  return `-${String(Math.round(performance.now() % TURN_MS))}ms`;
}
