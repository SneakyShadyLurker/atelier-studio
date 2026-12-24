/** The sun over the building. The beam falls at the height the sun had when
 * the front picture was made, so a morning batch reads low and long and a
 * noon batch steep. The night hours keep a low moon. */
const LOW = 37;
const HIGH = 55;
const DAWN = 5;
const DUSK = 21;

/** Angle of the beam's edge against the floor, in degrees. */
export function sunAngle(at: number): number {
  const time = new Date(at);
  const hour = time.getHours() + time.getMinutes() / 60;
  if (!Number.isFinite(hour)) return (LOW + HIGH) / 2;
  if (hour <= DAWN || hour >= DUSK) return LOW + 5;
  const height = Math.sin(Math.PI * (hour - DAWN) / (DUSK - DAWN));
  return LOW + 5 * (1 - height) + (HIGH - LOW) * height;
}

/** Without a picture, the sun stands where it stands now. */
export function setSun(at: number = Date.now(), root: HTMLElement = document.documentElement) {
  const angle = sunAngle(at).toFixed(1) + 'deg';
  if (root.style.getPropertyValue('--sun') !== angle) root.style.setProperty('--sun', angle);
}
