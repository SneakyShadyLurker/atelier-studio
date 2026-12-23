import type { Collection } from '@atelier/shared';
import type { AppView } from '../store/atelier';

/**
 * True for feed scopes (Unsorted, Pinned, Collection); false for management
 * views (Archive, Prompt Library, Text models). Exhaustive switch so adding a
 * new AppView kind forces an explicit decision.
 */
export function isFeedViewKind(kind: AppView['kind']): boolean {
  switch (kind) {
    case 'unsorted':
    case 'pinned':
    case 'collection':
      return true;
    case 'archive':
    case 'collections':
    case 'prompts':
    case 'text-models':
      return false;
    default: {
      // Compile-time exhaustiveness: a new AppView kind fails to assign to never here.
      const _exhaustive: never = kind;
      return Boolean(_exhaustive);
    }
  }
}

export function isFeedView(view: AppView): boolean {
  return isFeedViewKind(view.kind);
}

/**
 * Management views (Archive, Prompt Library, Text models) do not generate
 * images, so the Composer is only rendered on feed views.
 */
export function shouldShowComposer(view: AppView): boolean {
  return isFeedView(view);
}

function collectionName(collections: readonly Collection[], id: string): string | null {
  return collections.find((collection) => collection.id === id)?.name ?? null;
}

/**
 * The one scope title: the rail row's name for the view the content column
 * shows. Sidebar, Canvas and App's "Back to <scope>" labels all read it, so
 * the header, the rail and every Back button name the scope the same way.
 */
export function scopeTitle(view: AppView, collections: readonly Collection[]): string {
  switch (view.kind) {
    case 'unsorted':
      return 'Unsorted';
    case 'pinned':
      return 'Pinned';
    case 'collection':
      return collectionName(collections, view.id) ?? 'Collection';
    case 'archive': {
      const { scope } = view;
      if (scope.kind === 'all') return 'Archive';
      if (scope.kind === 'pinned') return 'Archive, pinned';
      if (scope.kind === 'unsorted') return 'Archive, unsorted';
      const name = collectionName(collections, scope.id);
      return name ? `Archive, ${name}` : 'Archive';
    }
    case 'collections':
      return 'Collections';
    case 'prompts':
      return 'Prompt Library';
    case 'text-models':
      return 'Text models';
    default: {
      const _exhaustive: never = view;
      return String(_exhaustive);
    }
  }
}
