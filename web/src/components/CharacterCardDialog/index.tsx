import { CHARACTER_CARD_DIRECTION_MAX_CHARS } from '@atelier/shared';
import type { CharacterCardKind } from '@atelier/shared';
import { useId, useState } from 'react';
import { DescribeDialog } from '../DescribeDialog';
import styles from './index.module.css';

interface CharacterCardDialogProps {
  /** The steering and kind of the tile's unfinished attempt, so a plain retry keeps them. */
  initial: { readonly direction: string; readonly kind: CharacterCardKind };
  /** Receives the direction ('' when left blank) and the chosen kind; the caller closes the dialog. */
  onSubmit: (direction: string, kind: CharacterCardKind) => void;
  onCancel: () => void;
}

const KINDS: readonly { kind: CharacterCardKind; title: string; placeholder: string }[] = [
  {
    kind: 'subject',
    title: 'Single subject',
    placeholder: 'Optional, e.g. a retired sea captain, gruff but kind, who speaks with a Scottish lilt',
  },
  {
    kind: 'group',
    title: 'Multiple subjects (2–3)',
    placeholder: 'Optional, e.g. two sisters who run a failing vineyard together and never agree on anything',
  },
  {
    kind: 'scenario',
    title: 'Scenario',
    placeholder: 'Optional, e.g. a rain-soaked port city where you arrive as the new harbour inspector',
  },
];

// What leaves the app on submit, and where the result goes. It stays the same
// across kinds: DescribeDialog clears its field whenever `body` changes.
const SENT = 'Ephemera gets this image and its prompt, and keeps the card.';

// Card kind and optional steering before an Ephemera character card is
// written. Submitting closes at once: the card is written in the background
// and the tile's spinner and the result toast report it.
export default function CharacterCardDialog({ initial, onSubmit, onCancel }: CharacterCardDialogProps) {
  const [kind, setKind] = useState<CharacterCardKind>(initial.kind);
  const name = useId();
  const placeholder = KINDS.find((option) => option.kind === kind)?.placeholder ?? '';
  return (
    <DescribeDialog
      title="Create a character card"
      body={SENT}
      fieldLabel="Direction for the character card"
      placeholder={placeholder}
      maxLength={CHARACTER_CARD_DIRECTION_MAX_CHARS}
      submitLabel="Create card"
      busy={false}
      optional
      initialText={initial.direction}
      onSubmit={(direction) => { onSubmit(direction, kind); }}
      onCancel={onCancel}
    >
      <fieldset className={styles.kinds}>
        <legend className="srOnly">Card type</legend>
        {KINDS.map((option) => (
          <label key={option.kind} className={styles.kind}>
            <input
              type="radio"
              className="srOnly"
              name={name}
              value={option.kind}
              checked={kind === option.kind}
              onChange={() => { setKind(option.kind); }}
            />
            <span className={styles.kindTitle}>{option.title}</span>
          </label>
        ))}
      </fieldset>
    </DescribeDialog>
  );
}
