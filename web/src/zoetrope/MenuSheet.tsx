import type { ReactNode, RefObject } from 'react';
import OverflowMenu from '../components/OverflowMenu';
import { I } from '../components/icons/I';

export interface Choice {
  id: string;
  label: string;
  count?: number;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  select: () => void;
}

export interface Section {
  key: string;
  label?: string;
  choices: readonly Choice[];
}

interface Props {
  label: string;
  anchorRef: RefObject<HTMLButtonElement | null>;
  sections: readonly Section[];
  close: () => void;
  footer?: ReactNode;
}

/** Reuse the native anchors, sheet, keyboard roving and close-before-action
 * contract of the batch menu. Labels need not be unique, even within a group. */
export function MenuSheet({ label, anchorRef, sections, close, footer }: Props) {
  const actions = new Map<string, () => void>();
  const groups = sections.map(({ choices, ...group }) => ({
    ...group,
    items: choices.map(({ id, select, ...choice }) => {
      const action = group.key + '/' + id;
      actions.set(action, select);
      return { ...choice, action, icon: choice.checked ? <I.check /> : null };
    }),
  }));
  return <OverflowMenu
    open navigation label={label} anchorRef={anchorRef} groups={groups} footer={footer}
    onClose={close} onSelect={id => { actions.get(id)?.(); }}
  />;
}
