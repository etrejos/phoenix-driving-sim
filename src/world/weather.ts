/** Monsoon dust-storm (haboob) state: a dust wall rolls in, chokes visibility
 *  for ~40 s, then clears. Scheduled randomly; read by Environment + DustStorm. */
export const weather = {
  /** current intensity 0..1 (eased) */
  haboob: 0,
  target: 0,
  /** seconds until the next event */
  nextIn: 100 + Math.random() * 140,
  /** seconds remaining in the current event */
  duration: 0,
};

// debug/verification aid
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__weather = weather;

export function updateWeather(dt: number) {
  if (weather.nextIn > 0) {
    weather.nextIn -= dt;
    if (weather.nextIn <= 0) {
      weather.target = 0.72 + Math.random() * 0.28;
      weather.duration = 35 + Math.random() * 25;
    }
  } else if (weather.duration > 0) {
    weather.duration -= dt;
    if (weather.duration <= 0) weather.target = 0;
  } else if (weather.haboob < 0.03 && weather.target === 0) {
    weather.nextIn = 160 + Math.random() * 200;
  }
  // the wall advances slowly, clears quicker
  const rate = weather.target > weather.haboob ? 0.055 : 0.22;
  weather.haboob += (weather.target - weather.haboob) * Math.min(1, dt * rate);
  if (Math.abs(weather.haboob - weather.target) < 0.005)
    weather.haboob = weather.target;
}
