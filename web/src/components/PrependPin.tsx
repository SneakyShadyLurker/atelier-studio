import { Component, type RefObject } from 'react';

interface Props {
  batches: readonly { id: string }[];
  height: number;
  scroller: RefObject<HTMLElement | null>;
  scrollToEnd: () => void;
}

// A scrollbar jump can reach the end after the virtualizer chose its
// anchor but before the browser delivers the scroll event. Read the actual
// old end immediately before React mutates the list. A layout effect alone
// would see the taller list and could no longer distinguish this reader
// from someone partway through the feed.
export class PrependPin extends Component<Props, unknown, number | null> {
  override getSnapshotBeforeUpdate(previous: Props) {
    const { batches, scroller } = this.props;
    const added = batches.length - previous.batches.length;
    const prepended = added > 0 && previous.batches.length > 0
      && batches[added]?.id === previous.batches[0]?.id
      && batches.at(-1)?.id === previous.batches.at(-1)?.id;
    // The old first row gains its inter-batch gap on remeasurement.
    const grew = batches === previous.batches && this.props.height > previous.height;
    if (!prepended && !grew) return null;
    const element = scroller.current;
    if (!element || element.scrollHeight <= element.clientHeight) return null;
    return element.scrollHeight - element.clientHeight;
  }

  override componentDidUpdate(_previous: Props, _state: unknown, oldEnd?: number | null) {
    // A view transition can keep the old DOM live after the snapshot.
    // Check the latest position, before the parent reconciles its anchor.
    const element = this.props.scroller.current;
    if (oldEnd != null && element && Math.abs(element.scrollTop - oldEnd) <= 1) {
      this.props.scrollToEnd();
    }
  }

  override render() {
    return null;
  }
}
