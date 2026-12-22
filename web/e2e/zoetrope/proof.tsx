import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StripDriver } from '../../src/zoetrope/strip/driver';
import { WINDOW_SIZE, windowStart, type StripItem } from '../../src/zoetrope/strip/plan';
import { batches } from '../studio/fixture';
import { ProofDesk } from './proof-desk';

interface Picture extends StripItem {
  src: string;
  clip?: string;
}

const params = new URLSearchParams(location.search);
const historyChange = params.get('arrival');
const startIndex = historyChange === 'older' ? 100 : historyChange === 'newer' ? 1975 : 960;
const thumbWidth = 1536;

async function assets() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = thumbWidth;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const posters: Blob[] = [];
  for (const batch of batches) {
    const tile = batch.tiles[0];
    if (tile?.status !== 'done') throw new Error('Expected finished studio picture');
    const image = new Image();
    image.src = tile.url;
    await image.decode();
    ctx.drawImage(image, 0, 0, thumbWidth, thumbWidth);
    posters.push(await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => { if (blob) resolve(blob); else reject(new Error('Thumbnail encoding failed')); }, 'image/jpeg', 0.9);
    }));
  }
  // Record a short, local silent clip from the same artwork. Only the front
  // clip plays. All other clips cost a thumbnail, just like closed pictures.
  const stream = canvas.captureStream(12);
  const recorder = new MediaRecorder(stream);
  const recording = new Promise<Blob>((resolve, reject) => {
    const pieces: Blob[] = [];
    recorder.ondataavailable = event => pieces.push(event.data);
    recorder.onerror = () => { reject(new Error('Recording failed')); };
    recorder.onstop = () => { resolve(new Blob(pieces, { type: recorder.mimeType })); };
  });
  recorder.start();
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = '#f4ead7';
    ctx.fillRect(48 * i, 0, 24, thumbWidth);
    await new Promise(resolve => setTimeout(resolve, 92));
  }
  recorder.stop();
  const clip = await recording;
  stream.getTracks().forEach(track => { track.stop(); });
  if (!clip.size) throw new Error('Empty clip');
  const items: Picture[] = Array.from({ length: 2000 }, (_, i) => {
    const batch = Math.floor(i / 4);
    const poster = posters[(i + batch) % posters.length];
    if (!poster) throw new Error('No poster');
    return {
      tileId: String(i), batchId: String(batch), ratio: '1:1',
      src: URL.createObjectURL(poster),
      ...(i % 12 === 0 ? { clip: URL.createObjectURL(clip) } : {}),
    };
  });
  return items;
}

function viewport() {
  return {
    width: innerWidth, height: innerWidth < 768 ? innerHeight * 0.41 : Math.min(innerHeight * 0.545, 640),
    touch: matchMedia('(hover: none), (any-pointer: coarse)').matches,
  };
}

function Proof({ items }: { items: Picture[] }) {
  const press = useRef<{ x: number; hit: string | null } | null>(null);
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
    settled(id) { document.body.dataset.settled = id; },
  }));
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
