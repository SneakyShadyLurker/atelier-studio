import { Component, type RefObject } from 'react';

interface Props {
  batches: readonly { id: string }[];
  height: number;
  scroller: RefObject<HTMLElement | null>;
  scrollToEnd: () => void;
}

export function prependedRows(previous: Props['batches'], next: Props['batches']): boolean {
  const added = next.length - previous.length;
  return added > 0 && previous.length > 0 && next[added]?.id === previous[0]?.id
    && next.at(-1)?.id === previous.at(-1)?.id;
}

interface Snapshot {
  end: number;
  padding: number;
}

function bottomPadding(element: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(element).paddingBottom) || 0;
}

// A scrollbar jump can reach the end after the virtualizer chose its
// anchor but before the browser delivers the scroll event. Read the actual
// old end immediately before React mutates the list. A layout effect alone
// would see the taller list and could no longer distinguish this reader
// from someone partway through the feed.
export class PrependPin extends Component<Props, unknown, Snapshot | null> {
  override getSnapshotBeforeUpdate(previous: Props) {
    const { batches, scroller } = this.props;
    const prepended = prependedRows(previous.batches, batches);
    // The old first row gains its inter-batch gap on remeasurement.
    const grew = batches === previous.batches && this.props.height > previous.height;
    if (!prepended && !grew) return null;
    const element = scroller.current;
    if (!element || element.scrollHeight <= element.clientHeight) return null;
    return { end: element.scrollHeight - element.clientHeight, padding: bottomPadding(element) };
  }

  override componentDidUpdate(_previous: Props, _state: unknown, snapshot?: Snapshot | null) {
    // A view transition can keep the old DOM live after the snapshot.
    // Check the latest position, before the parent reconciles its anchor.
    const element = this.props.scroller.current;
    if (!snapshot || !element) return;
    // The dock can fold while the transition still shows the old list.
    // Its shrinking reserve clamps the old end before the new rows land.
    // Match that exact clamp too, without widening the one-pixel tolerance.
    const clamped = snapshot.end + Math.min(0, bottomPadding(element) - snapshot.padding);
    if (Math.abs(element.scrollTop - snapshot.end) <= 1 || Math.abs(element.scrollTop - clamped) <= 1) {
      this.props.scrollToEnd();
    }
  }

  override render() {
    return null;
  }
}
