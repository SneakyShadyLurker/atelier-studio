import { localStorageOrUndefined, storageGet, storageSet } from './safeStorage';

export type Ui = 'classic' | 'zoetrope';
export type Tone = 'black' | 'white';
export type Room = Tone | 'follow';

export function readUi(storage = localStorageOrUndefined()): Ui {
  // A fresh profile gets the desk. A blocked read keeps the recovery
  // path to Classic, exactly as the first-paint script does.
  if (!storage) return 'classic';
  try {
    const saved = storage.getItem('atelier.ui');
    return saved === null || saved === 'zoetrope' ? 'zoetrope' : 'classic';
  } catch {
    return 'classic';
  }
}

export function saveUi(choice: Ui, storage = localStorageOrUndefined()): boolean {
  return storageSet(storage, 'atelier.ui', choice) && storageGet(storage, 'atelier.ui') === choice;
}

export function readRoom(storage = localStorageOrUndefined()): Room | null {
  const room = storageGet(storage, 'atelier.room');
  return room === 'white' || room === 'black' || room === 'follow' ? room : null;
}

export function lastTone(storage = localStorageOrUndefined()): Tone | null {
  const tone = storageGet(storage, 'atelier.tone');
  return tone === 'white' || tone === 'black' ? tone : null;
}
