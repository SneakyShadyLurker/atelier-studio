import type { Batch, VideoSequenceSummary } from '@atelier/shared';
import { downloadSequenceMaster } from '../api/sequences';
import { useSaveMutation } from './useSaveMutation';

interface DownloadSequenceMasterInput {
  readonly batch: Batch;
  readonly sequence: VideoSequenceSummary;
}

export function useDownloadSequenceMaster() {
  return useSaveMutation<DownloadSequenceMasterInput>(({ batch, sequence }) => downloadSequenceMaster(batch, sequence));
}
