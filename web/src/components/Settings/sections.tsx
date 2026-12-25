import type { ReactNode } from 'react';
import { isSharedSettingsSection, SETTINGS_SECTIONS, type SettingsSection } from '../../store/atelier';
import { I } from '../icons/I';

interface SectionEntry {
  readonly label: string;
  readonly icon: ReactNode;
}

export const SECTION_ENTRY: Readonly<Record<SettingsSection, SectionEntry>> = {
  'image-models': { label: 'Image models', icon: <I.image /> },
  'text-models': { label: 'Text models', icon: <I.chip /> },
  appearance: { label: 'Appearance', icon: <I.contrast /> },
  'shared-setup': { label: 'Shared setup', icon: <I.people /> },
  providers: { label: 'Providers', icon: <I.plug /> },
};

interface SectionGroup {
  /** Says whom a change in the group's sections reaches. */
  readonly label: string;
  readonly sections: readonly SettingsSection[];
}

const PERSONAL: SectionGroup = {
  label: 'For you',
  sections: SETTINGS_SECTIONS.filter((section) => !isSharedSettingsSection(section)),
};

const SHARED: SectionGroup = {
  label: 'Text models for everyone',
  sections: SETTINGS_SECTIONS.filter(isSharedSettingsSection),
};

/** The section list: a person's own settings, then, for a text admin, everyone's. */
export function sectionGroups(withShared: boolean): readonly SectionGroup[] {
  return withShared ? [PERSONAL, SHARED] : [PERSONAL];
}
