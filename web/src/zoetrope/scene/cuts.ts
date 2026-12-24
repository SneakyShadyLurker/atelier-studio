/** Letters cut through the wall are light in the shade and dark in the sun.
 * CSS splits them at the beam's edge (building.css, [data-cut]); it only
 * needs to know where each block stands on the wall. One observer and one
 * read per frame serve every block. */
const cuts = new Set<HTMLElement>();
let observer: ResizeObserver | null = null;
let frame = 0;

/** All boxes first, then all writes: one layout for the whole set. */
function read(nodes: Iterable<HTMLElement>) {
  const places = Array.from(nodes, node => [node, node.getBoundingClientRect()] as const);
  for (const [node, box] of places) {
    if (!box.width) continue;
    node.style.setProperty('--cx', (box.left + box.width / 2).toFixed(1) + 'px');
    node.style.setProperty('--cy', (box.top + box.height / 2).toFixed(1) + 'px');
  }
}

export function placeCuts() {
  if (frame || !cuts.size) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    read(cuts);
  });
}

/** Ref callback for a block of cut lettering. */
export function cut(node: HTMLElement | null) {
  if (!node) return;
  if (!observer) {
    observer = new ResizeObserver(placeCuts);
    window.addEventListener('resize', placeCuts);
    document.addEventListener('scroll', placeCuts, { capture: true, passive: true });
  }
  cuts.add(node);
  observer.observe(node);
  const stage = node.closest('[data-cut-stage]');
  if (stage) observer.observe(stage);
  // The first paint must already be split in the right place.
  read([node]);
  return () => {
    cuts.delete(node);
    observer?.unobserve(node);
    if (cuts.size) return;
    observer?.disconnect();
    observer = null;
    window.removeEventListener('resize', placeCuts);
    document.removeEventListener('scroll', placeCuts, { capture: true });
    cancelAnimationFrame(frame);
    frame = 0;
  };
}
