import { useEffect, useRef } from 'react';
import { useRovingTabIndex } from '../../hooks/useRovingTabIndex';
import tabs from '../../styles/tabs.module.css';

export interface TabItem<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly count?: number;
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
 * Horizontal header tab strip shared by managed views (Prompt Library, Text
 * models). Provides roving arrow-key focus and keeps the active tab scrolled
 * into view when narrow phone viewports overflow sideways.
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

  // The phone tab strip scrolls sideways: keep the active tab in view (on
  // mount too, so a restored tab is not parked past the edge). Only the strip
  // scrolls; scrollIntoView would also move the page.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const revealActive = () => {
      const active = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!active || strip.scrollWidth <= strip.clientWidth) return;
      const stripBox = strip.getBoundingClientRect();
      const tabBox = active.getBoundingClientRect();
      const edge = Number.parseFloat(getComputedStyle(strip).scrollPaddingInlineStart) || 0;
      if (tabBox.left < stripBox.left + edge) strip.scrollBy({ left: tabBox.left - (stripBox.left + edge) });
      else if (tabBox.right > stripBox.right - edge) strip.scrollBy({ left: tabBox.right - (stripBox.right - edge) });
    };
    revealActive();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealActive);
    observer.observe(strip);
    return () => { observer.disconnect(); };
  }, [activeId]);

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
          {item.count !== undefined && <span className={tabs.count} aria-hidden="true">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}
