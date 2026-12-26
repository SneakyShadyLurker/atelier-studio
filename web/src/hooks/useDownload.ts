import type { Batch, DoneTile } from '@atelier/shared';
import { downloadTile } from '../api/images';
import { useSaveMutation } from './useSaveMutation';

interface DownloadInput {
  batch: Batch;
  tile: DoneTile;
}

export function useDownload() {
  return useSaveMutation<DownloadInput>(({ batch, tile }) => downloadTile(batch, tile));
}
