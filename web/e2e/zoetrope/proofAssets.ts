import type { StripItem } from '../../src/zoetrope/strip/plan';
import { batches } from '../studio/fixture';

interface Picture extends StripItem {
  src: string;
  clip?: string;
}

const thumbWidth = 1536;

export async function assets(mimeType?: string) {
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
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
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
  if (mimeType && !clip.type.startsWith(mimeType)) throw new Error('Unexpected recording format');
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
