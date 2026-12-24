import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StripDriver } from '../../src/zoetrope/strip/driver';
import { WINDOW_SIZE, windowStart } from '../../src/zoetrope/strip/plan';
import { enteringWindow, preparePosters } from '../../src/zoetrope/strip/posters';
import { assets } from './proofAssets';
import { ProofDesk } from './proof-desk';

const params = new URLSearchParams(location.search);
const historyChange = params.get('arrival');
const startIndex = historyChange === 'older' ? 100 : historyChange === 'newer' ? 1975 : 960;

function viewport() {
  return {
    width: innerWidth, height: innerWidth < 768 ? innerHeight * 0.41 : Math.min(innerHeight * 0.545, 640),
    touch: matchMedia('(hover: none), (any-pointer: coarse)').matches,
  };
}

function Proof({ items }: { items: Awaited<ReturnType<typeof assets>> }) {
  const press = useRef<{ x: number; hit: string | null } | null>(null);
  const [moving, setMoving] = useState(false);
  const [row, setRow] = useState(items);
  const [start, setStart] = useState(windowStart(startIndex, items.length));
  const [driver] = useState(() => new StripDriver(items, viewport(), String(startIndex), {
    window: setStart,
    front(id) {
      for (const video of document.querySelectorAll<HTMLVideoElement>('#strip video')) {
        if (video.parentElement?.dataset.tile === id) void video.play().catch(() => undefined);
        else video.pause();
      }
    },
    settled(id) { setMoving(false); document.body.dataset.settled = id; },
  }));
  useEffect(() => {
    if (!moving) return;
    return preparePosters(enteringWindow(row, start).map(item => item.src));
  }, [moving, row, start]);
  useLayoutEffect(() => {
    driver.paint();
  });
  useLayoutEffect(() => {
    const resize = () => { driver.resize(viewport()); };
    window.addEventListener('resize', resize);
    driver.jump(String(startIndex));
    document.body.dataset.count = String(items.length);
    document.body.dataset.batches = String(new Set(items.map(item => item.batchId)).size);
    document.body.dataset.clips = String(items.filter(item => item.clip).length);
    return () => {
      window.removeEventListener('resize', resize);
      driver.stop();
    };
  }, [driver, items]);
  return <main>
    <div id="strip"
      onPointerDown={event => {
        const hit = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tile]') : null;
        press.current = { x: event.clientX, hit: hit?.dataset.tile ?? null };
        if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
        delete document.body.dataset.settled;
        setMoving(true);
        driver.begin(event.clientX, event.timeStamp);
      }}
      onPointerMove={event => { driver.dragTo(event.clientX, event.timeStamp); }}
      onPointerUp={event => {
        const down = press.current;
        press.current = null;
        const tapped = down && Math.abs(event.clientX - down.x) < 6;
        driver.release(event.timeStamp, !!tapped);
        if (tapped) {
          const opened = driver.tap(event.pointerType, down.x, down.hit);
          if (opened) document.body.dataset.opened = opened;
        }
      }}
      onPointerCancel={event => { driver.release(event.timeStamp, true); }}
      onWheel={event => {
        if (event.ctrlKey) return;
        const { deltaMode, deltaX, deltaY } = event;
        const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
        setMoving(true);
        driver.wheel(delta * (deltaMode === 1 ? 40 : deltaMode === 2 ? innerWidth : 1), event.timeStamp);
      }}
    >
      {row.slice(start, start + WINDOW_SIZE).map(item =>
        <div className="slit" key={item.tileId} data-tile={item.tileId}
          ref={node => { driver.register(item.tileId, node); }}>
          <img alt="" draggable={false} src={item.src} />
          {item.clip && <video src={item.clip} muted playsInline loop preload="none" />}
        </div>,
      )}
    </div>
    {historyChange && <button type="button" onClick={() => {
      driver.replace(allItems);
      setRow(allItems);
    }}>Load pictures</button>}
    {params.has('desk') && <ProofDesk />}
  </main>;
}

const root = document.getElementById('root');
if (!root) throw new Error('No proof root');
const assetsForProof = await assets();
const allItems = historyChange
  ? assetsForProof.map(item => ({ ...item, ratio: '3:4' as const, batchId: item.tileId }))
  : assetsForProof;
const items = historyChange === 'older' ? allItems.slice(100) : historyChange === 'newer' ? allItems.slice(0, -24) : allItems;
createRoot(root).render(<Proof items={items} />);
