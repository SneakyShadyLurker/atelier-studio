import type { CSSProperties, ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

/*
 * The set is drawn on one 16px grid with one rule: a quiet round-ended line,
 * and where the meaning sits, a grain. The grain moves when its control is
 * hovered or focused (styles/global.css, "Icon grain"): it drops into the
 * tray, slides along the control, falls onto the shelf.
 */
function icon(children: ReactNode, props: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Where the grain (or a drawn part) goes on hover: x, y in grid units, then scale. */
function travel(x: number, y: number, scale = 1): CSSProperties {
  return { '--grain-x': `${String(x)}px`, '--grain-y': `${String(y)}px`, '--grain-scale': scale } as CSSProperties;
}

function grain(cx: number, cy: number, r = 1.2, to: CSSProperties = travel(0, 0, 1.35)) {
  return <circle data-grain="" cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" style={to} />;
}

const FOLDER = 'M2 5.2a1.7 1.7 0 0 1 1.7-1.7h2a1.7 1.7 0 0 1 1.3.6l.6.7h4.7A1.7 1.7 0 0 1 14 6.5v4.8a1.7 1.7 0 0 1-1.7 1.7H3.7A1.7 1.7 0 0 1 2 11.3Z';
const LENS = <><circle cx="7" cy="7" r="4.4" /><path d="m10.4 10.4 3.1 3.1" /></>;
const ALERT = <><path d="M6.7 3.1a1.5 1.5 0 0 1 2.6 0l4.5 7.9a1.5 1.5 0 0 1-1.3 2.2h-9A1.5 1.5 0 0 1 2.2 11Z" /><path d="M8 6.2v2.6" />{grain(8, 10.9, 0.9)}</>;

export const I = {
  inbox: (props: IconProps = {}) => icon(<><path d="M2 9.4h3.2l1.1 1.7h3.4l1.1-1.7H14" /><path d="M2 9.4v2.1a1.7 1.7 0 0 0 1.7 1.7h8.6a1.7 1.7 0 0 0 1.7-1.7V9.4" />{grain(8, 4.6, 1.4, travel(0, 2.6))}</>, props),
  arrow: (props: IconProps = {}) => icon(<><path d="M2.8 8h10" /><path d="M8.6 3.8 12.8 8l-4.2 4.2" /></>, props),
  close: (props: IconProps = {}) => icon(<><path d="m4 4 8 8" /><path d="m12 4-8 8" /></>, props),
  menu: (props: IconProps = {}) => icon(<><path d="M3 5.2h10" /><path d="M3 10.8h5.6" />{grain(12.1, 10.8, 1.2, travel(-1.4, 0))}</>, props),
  more: (props: IconProps = {}) => icon(<><g fill="currentColor" stroke="none"><circle cx="3.4" cy="8" r="1.15" /><circle cx="12.6" cy="8" r="1.15" /></g>{grain(8, 8, 1.15)}</>, props),
  download: (props: IconProps = {}) => icon(<><path d="M3 13.2h10" /><g data-grain="" style={travel(0, 1.2)}><path d="M8 2.4v7.2" /><path d="M4.9 6.6 8 9.7l3.1-3.1" /></g></>, props),
  trash: (props: IconProps = {}) => icon(<><g data-grain="" style={travel(0, -0.9)}><path d="M2.8 4.4h10.4" /><path d="M6 4.4v-.8a1.2 1.2 0 0 1 1.2-1.2h1.6A1.2 1.2 0 0 1 10 3.6v.8" /></g><path d="m4.1 6.4.4 5.5A1.6 1.6 0 0 0 6.1 13.4h3.8a1.6 1.6 0 0 0 1.6-1.5l.4-5.5" /></>, props),
  archive: (props: IconProps = {}) => icon(<><path d="M2.3 3.2h11.4v2.6H2.3z" /><path d="M3.3 5.8v5.5A1.7 1.7 0 0 0 5 13h6a1.7 1.7 0 0 0 1.7-1.7V5.8" />{grain(8, 8.6, 1.2, travel(0, 1.8))}</>, props),
  /** A page with one slot left open: the Prompt Library and its templates. */
  library: (props: IconProps = {}) => icon(<><rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2.6" /><path d="M5.4 6.1h5.2" /><path d="M5.4 9.9h1.4" />{grain(10, 9.9, 1.2, travel(-1.1, 0))}</>, props),
  copy: (props: IconProps = {}) => icon(<><g data-grain="" style={travel(0.8, 0.8)}><rect x="5.7" y="5.7" width="7.8" height="7.8" rx="2.2" /></g><path d="M3.6 10.1a1.9 1.9 0 0 1-1.1-1.7V4.6a2.1 2.1 0 0 1 2.1-2.1h3.8a1.9 1.9 0 0 1 1.7 1.1" /></>, props),
  reroll: (props: IconProps = {}) => icon(<g data-turn=""><path d="M13 8.4A5 5 0 1 1 11.6 4.5" /><path d="M11.8 1.9v2.8H9" /></g>, props),
  /** Back the way it came: the text Enhance replaced. */
  undo: (props: IconProps = {}) => icon(<><g data-grain="" style={travel(-1, 0)}><path d="M5.4 2.9 2.6 5.7l2.8 2.8" /><path d="M2.6 5.7h6.6a3.8 3.8 0 0 1 0 7.6H8" /></g>{grain(4.6, 13.3, 1.2, travel(1.2, 0))}</>, props),
  dice: (props: IconProps = {}) => icon(<g data-turn=""><rect x="2.4" y="2.4" width="11.2" height="11.2" rx="3" /><g fill="currentColor" stroke="none"><circle cx="5.6" cy="5.6" r="1" /><circle cx="10.4" cy="5.6" r="1" /><circle cx="8" cy="8" r="1" /><circle cx="5.6" cy="10.4" r="1" /><circle cx="10.4" cy="10.4" r="1" /></g></g>, props),
  clock: (props: IconProps = {}) => icon(<><circle cx="8" cy="8" r="5.6" /><path d="M8 4.9V8l2.1 1.4" /></>, props),
  alert: (props: IconProps = {}) => icon(ALERT, props),
  check: (props: IconProps = {}) => icon(<path d="M3.2 8.6 6.5 12 12.9 4.6" />, props),
  warn: (props: IconProps = {}) => icon(ALERT, props),
  expand: (props: IconProps = {}) => icon(<><g data-grain="" style={travel(0.8, -0.8)}><path d="M9.6 2.8h3.6v3.6" /></g><g data-grain="" style={travel(-0.8, 0.8)}><path d="M6.4 13.2H2.8V9.6" /></g>{grain(8, 8, 1.4, travel(0, 0, 1.4))}</>, props),
  play: (props: IconProps = {}) => icon(<path d="M5.6 4.1a.9.9 0 0 1 1.4-.8l5.1 3.9a1 1 0 0 1 0 1.6L7 12.7a.9.9 0 0 1-1.4-.8Z" fill="currentColor" />, props),
  film: (props: IconProps = {}) => icon(<><rect x="2" y="3.4" width="12" height="9.2" rx="2.2" /><path d="M5.2 3.4v9.2" /><path d="M10.8 3.4v9.2" />{grain(8, 8, 1.2, travel(1, 0))}</>, props),
  extend: (props: IconProps = {}) => icon(<><path d="M2.6 4.4v7.2" /><g data-grain="" style={travel(1, 0)}><path d="M5.6 8h7.6" /><path d="M10 4.8 13.2 8 10 11.2" /></g></>, props),
  image: (props: IconProps = {}) => icon(<><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.8" /><path d="m13.6 10.4-2.5-2.7a1.4 1.4 0 0 0-2.1 0l-5 5.5" />{grain(5.9, 5.9, 1.25, travel(0.8, -0.6))}</>, props),
  /** JSON output capability ({}). */
  braces: (props: IconProps = {}) => icon(<><path d="M6 2.8h-.5a1.7 1.7 0 0 0-1.7 1.7v1.8L2.4 8l1.4 1.7v1.8a1.7 1.7 0 0 0 1.7 1.7H6" /><path d="M10 2.8h.5a1.7 1.7 0 0 1 1.7 1.7v1.8L13.6 8l-1.4 1.7v1.8a1.7 1.7 0 0 1-1.7 1.7H10" />{grain(8, 8, 1)}</>, props),
  /** Reasoning capability (three waves). */
  reasoning: (props: IconProps = {}) => icon(<><path d="M2 5c1.5-1.4 2.9-1.4 4.4 0s2.9 1.4 4.4 0 2.3-1 3.2 0" /><path d="M2 8.4c1.5-1.4 2.9-1.4 4.4 0s2.9 1.4 4.4 0 2.3-1 3.2 0" /><path d="M2 11.8c1.5-1.4 2.9-1.4 4.4 0s2.9 1.4 4.4 0 2.3-1 3.2 0" /></>, props),
  chip: (props: IconProps = {}) => icon(<><rect x="4" y="4" width="8" height="8" rx="2.2" /><path d="M6.4 1.9V4M9.6 1.9V4M6.4 12v2.1M9.6 12v2.1M1.9 6.4H4M1.9 9.6H4M12 6.4h2.1M12 9.6h2.1" />{grain(8, 8, 1.4)}</>, props),
  paperclip: (props: IconProps = {}) => icon(<path d="m13 7.4-5.3 5.3a3.2 3.2 0 0 1-4.6-4.6l5.8-5.7a2.1 2.1 0 0 1 3 3L6.2 11a1.05 1.05 0 0 1-1.5-1.5l5.1-5" />, props),
  penLine: (props: IconProps = {}) => icon(<><path d="M9.2 3.9 12 6.7" /><path d="M10.9 2.2a1.7 1.7 0 0 1 2.4 0l.4.4a1.7 1.7 0 0 1 0 2.4l-7.8 7.8-3.4.6.6-3.4Z" />{grain(12.9, 13, 1.1, travel(-2.6, 0))}</>, props),
  caret: (props: IconProps = {}) => icon(<path d="M4.4 6.4 8 10l3.6-3.6" />, props),
  info: (props: IconProps = {}) => icon(<><circle cx="8" cy="8" r="5.9" /><path d="M8 7.6v3.2" />{grain(8, 5.1, 0.95)}</>, props),
  pencil: (props: IconProps = {}) => icon(<><path d="M9.2 3.9 12 6.7" /><path d="M10.9 2.2a1.7 1.7 0 0 1 2.4 0l.4.4a1.7 1.7 0 0 1 0 2.4l-7.8 7.8-3.4.6.6-3.4Z" /></>, props),
  chevronLeft: (props: IconProps = {}) => icon(<path d="M9.8 3.9 5.7 8l4.1 4.1" />, props),
  chevronRight: (props: IconProps = {}) => icon(<path d="M6.2 3.9 10.3 8l-4.1 4.1" />, props),
  folder: (props: IconProps = {}) => icon(<><path d={FOLDER} />{grain(11.2, 10.3, 1.15, travel(-3.2, -1.2))}</>, props),
  folderPlus: (props: IconProps = {}) => icon(<><path d={FOLDER} /><g data-grain="" style={travel(0, 0, 1.2)}><path d="M8 7.3v3.4" /><path d="M6.3 9h3.4" /></g></>, props),
  search: (props: IconProps = {}) => icon(<>{LENS}{grain(7, 7, 1.15, travel(0, 0, 1.6))}</>, props),
  zoomIn: (props: IconProps = {}) => icon(<>{LENS}<path d="M7 5.2v3.6" /><path d="M5.2 7h3.6" /></>, props),
  zoomOut: (props: IconProps = {}) => icon(<>{LENS}<path d="M5.2 7h3.6" /></>, props),
  star: (props: IconProps = {}) => icon(<path d="M7.1 2.7a1 1 0 0 1 1.8 0l1.2 2.5 2.7.4a1 1 0 0 1 .6 1.7l-2 1.9.5 2.7a1 1 0 0 1-1.5 1.1L8 11.7 5.6 13a1 1 0 0 1-1.5-1.1l.5-2.7-2-1.9a1 1 0 0 1 .6-1.7l2.7-.4Z" />, props),
  tag: (props: IconProps = {}) => icon(<><path d="M2.6 4.2v3.4c0 .4.2.9.5 1.2l4.5 4.5a1.7 1.7 0 0 0 2.4 0l3.3-3.3a1.7 1.7 0 0 0 0-2.4L8.8 3.1a1.7 1.7 0 0 0-1.2-.5H4.2a1.6 1.6 0 0 0-1.6 1.6Z" />{grain(5.7, 5.7, 1)}</>, props),
  /** Two sliders; their knobs trade places a little. */
  settings: (props: IconProps = {}) => icon(<><path d="M2.4 5h11.2" /><path d="M2.4 11h11.2" />{grain(10.2, 5, 1.9, travel(-3, 0))}{grain(5.8, 11, 1.9, travel(3, 0))}</>, props),
  sun: (props: IconProps = {}) => icon(<><circle cx="8" cy="8" r="2.7" fill="currentColor" stroke="none" /><g data-turn="" fill="currentColor" stroke="none"><circle cx="8" cy="2.6" r=".85" /><circle cx="8" cy="13.4" r=".85" /><circle cx="2.6" cy="8" r=".85" /><circle cx="13.4" cy="8" r=".85" /><circle cx="4.2" cy="4.2" r=".85" /><circle cx="11.8" cy="11.8" r=".85" /><circle cx="4.2" cy="11.8" r=".85" /><circle cx="11.8" cy="4.2" r=".85" /></g></>, props),
  moon: (props: IconProps = {}) => icon(<><path d="M13.3 9.4A5.6 5.6 0 0 1 6.6 2.7a.4.4 0 0 0-.5-.5 6 6 0 1 0 7.7 7.7.4.4 0 0 0-.5-.5Z" />{grain(11.6, 4.4, 1.1, travel(-0.9, 0.9))}</>, props),
  /** One disc, half in light and half in dark: the theme. */
  contrast: (props: IconProps = {}) => icon(<><circle cx="8" cy="8" r="5.7" /><path d="M8 2.3a5.7 5.7 0 0 1 0 11.4Z" fill="currentColor" stroke="none" />{grain(5.3, 8, 1.15, travel(0, -1.4))}</>, props),
  /** Several people: what is set for everyone. */
  people: (props: IconProps = {}) => icon(<><circle cx="5.9" cy="5" r="2.3" /><path d="M1.9 13.2c.2-2.5 1.8-4 4-4s3.8 1.5 4 4" /><path d="M11.7 9.7c1.4.3 2.3 1.4 2.5 3" />{grain(11.5, 6, 1.55, travel(-0.6, 0))}</>, props),
  /** A plug: where text models come from. */
  plug: (props: IconProps = {}) => icon(<><g data-grain="" style={travel(0, 1)}><path d="M5.6 2.2v3.2" /><path d="M10.4 2.2v3.2" /></g><path d="M3.7 6.2h8.6v1.5a4.3 4.3 0 0 1-8.6 0Z" /><path d="M8 12v2" /></>, props),
  grip: (props: IconProps = {}) => icon(<g fill="currentColor" stroke="none"><circle cx="5.8" cy="3.9" r=".95" /><circle cx="10.2" cy="3.9" r=".95" /><circle cx="5.8" cy="8" r=".95" /><circle cx="10.2" cy="8" r=".95" /><circle cx="5.8" cy="12.1" r=".95" /><circle cx="10.2" cy="12.1" r=".95" /></g>, props),
  lock: (props: IconProps = {}) => icon(<><rect x="3.2" y="7" width="9.6" height="6.6" rx="2" /><path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" />{grain(8, 10.3, 1.05)}</>, props),
  plus: (props: IconProps = {}) => icon(<><path d="M8 3.2v9.6" /><path d="M3.2 8h9.6" /></>, props),
  layers: (props: IconProps = {}) => icon(<><g data-grain="" style={travel(0, -0.9)}><path d="M7.3 2.7 2.8 5.2a.4.4 0 0 0 0 .7l4.5 2.4c.4.3 1 .3 1.4 0l4.5-2.4a.4.4 0 0 0 0-.7L8.7 2.7a1.4 1.4 0 0 0-1.4 0Z" /></g><path d="m2.6 9.9 4.7 2.6c.4.3 1 .3 1.4 0l4.7-2.6" /></>, props),
  /** Grain gathering into something whole: every action that writes with a model. */
  sparkle: (props: IconProps = {}) => icon(<g fill="currentColor" stroke="none"><circle cx="10.2" cy="5.8" r="3.3" /><circle data-grain="" cx="5.3" cy="9.9" r="1.75" style={travel(1, -0.9)} /><circle data-grain="" cx="2.6" cy="13" r="1" style={travel(1.9, -1.9)} /><circle data-grain="" cx="4.6" cy="4.3" r="1.05" style={travel(1.7, 0.3)} /><circle data-grain="" cx="11.4" cy="11.9" r="1.15" style={travel(-0.3, -1.6)} /></g>, props),
  card: (props: IconProps = {}) => icon(<><rect x="3" y="2" width="10" height="12" rx="2.4" /><path d="M5.6 11.2c.3-1.5 1.3-2.2 2.4-2.2s2.1.7 2.4 2.2" />{grain(8, 6, 1.5, travel(0, -0.5))}</>, props),
};
