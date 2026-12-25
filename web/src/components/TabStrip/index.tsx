import { useRef } from 'react';
import { useRevealActive } from '../../hooks/useRevealActive';
import { useRovingTabIndex } from '../../hooks/useRovingTabIndex';
import tabs from '../../styles/tabs.module.css';

export interface TabItem<T extends string> {
  readonly id: T;
  readonly label: string;
}

interface TabStripProps<T extends string> {
  readonly items: readonly TabItem<T>[];
  readonly activeId: T;
  readonly ariaLabel: string;
  readonly tabId: (id: T) => string;
  readonly panelId: (id: T) => string;
  readonly onSelect: (id: T) => void;
}

/**
 * Horizontal header tab strip of a managed view (the Prompt Library). Provides
 * roving arrow-key focus and keeps the active tab scrolled into view when
 * narrow phone viewports overflow sideways.
 */
export function TabStrip<T extends string>({
  items,
  activeId,
  ariaLabel,
  tabId,
  panelId,
  onSelect,
}: TabStripProps<T>) {
  const activeIndex = Math.max(0, items.findIndex((item) => item.id === activeId));
  const roving = useRovingTabIndex<HTMLButtonElement>(items.length, activeIndex, { orientation: 'horizontal' });
  const stripRef = useRef<HTMLDivElement | null>(null);

  useRevealActive(stripRef, '[role="tab"][aria-selected="true"]', activeId);

  return (
    <div ref={stripRef} className={tabs.strip} role="tablist" aria-label={ariaLabel} onKeyDown={roving.onKeyDown}>
      {items.map((item, index) => (
        <button
          key={item.id}
          ref={(node) => {
            roving.rowRefs.current[index] = node;
          }}
          id={tabId(item.id)}
          type="button"
          role="tab"
          aria-selected={activeId === item.id}
          aria-controls={panelId(item.id)}
          tabIndex={activeId === item.id ? 0 : -1}
          className={activeId === item.id ? tabs.tabActive : tabs.tab}
          onClick={() => { onSelect(item.id); }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
