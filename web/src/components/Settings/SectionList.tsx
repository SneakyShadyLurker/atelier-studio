import { useId, useRef } from 'react';
import { useRevealActive } from '../../hooks/useRevealActive';
import type { SettingsSection } from '../../store/atelier';
import { SECTION_ENTRY, sectionGroups } from './sections';
import styles from './index.module.css';

interface SectionListProps {
  readonly active: SettingsSection;
  /** Whether the sections that set things up for everyone are listed. */
  readonly withShared: boolean;
  readonly onSelect: (section: SettingsSection) => void;
}

/**
 * The Settings sections, grouped by whom a change reaches. A column beside the
 * content, or a strip above it when the view is narrow (index.module.css). A
 * lone group needs no name: everything in it is the person's own.
 */
export function SectionList({ active, withShared, onSelect }: SectionListProps) {
  const labelId = useId();
  const listRef = useRef<HTMLElement | null>(null);
  // The group for everyone arrives with the admin probe, and the section in use with it.
  useRevealActive(listRef, '[aria-current="page"]', `${active} ${String(withShared)}`);
  const groups = sectionGroups(withShared);
  return (
    <nav ref={listRef} className={styles.sections} aria-label="Settings sections">
      {groups.map((group, index) => {
        const named = groups.length > 1;
        const id = `${labelId}-${String(index)}`;
        return (
          <div key={group.label} className={styles.sectionGroup} {...(named ? { role: 'group', 'aria-labelledby': id } : {})}>
            {named && <p id={id} className={styles.sectionGroupLabel}>{group.label}</p>}
            {group.sections.map((section) => {
              const { label, icon } = SECTION_ENTRY[section];
              const current = section === active;
              return (
                <button
                  key={section}
                  type="button"
                  className={current ? `${styles.section} ${styles.sectionActive} railActiveBar` : styles.section}
                  aria-current={current ? 'page' : undefined}
                  onClick={() => { if (!current) onSelect(section); }}
                >
                  <span className={styles.sectionIcon} aria-hidden="true">{icon}</span>
                  {label}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
