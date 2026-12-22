import { ClassicShell } from '../app/ClassicShell';
import type { Studio } from '../app/useStudio';

// The shared views stay usable while the new frame is built around them.
export default function Shell({ studio }: { studio: Studio }) {
  return <ClassicShell studio={studio} />;
}
