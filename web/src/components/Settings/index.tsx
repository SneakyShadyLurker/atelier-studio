import { useDeferredValue, useEffect, useId, useMemo, useRef, ViewTransition, type ReactNode } from 'react';
import { runWhenReachable } from '../../lib/focus';
import { takeSettingsArrivalFocus } from '../../lib/settingsNav';
import { isSharedSettingsSection, type SettingsSection } from '../../store/atelier';
import { useTextAdminState } from '../../hooks/useTextAdminState';
import { useTextModels } from '../../hooks/useTextModels';
import { useTextProviders } from '../../hooks/useTextProviders';
import type { ThemeMode } from '../../hooks/useTheme';
import { ManagedViewHeader } from '../ManagedViewHeader';
import { ErrorState, LoadingState } from '../StateView';
import Providers from '../TextModels/Providers';
import SharedSetup from '../TextModels/SharedSetup';
import YourPicks, { NoTextModelState } from '../TextModels/YourPicks';
import Appearance from './Appearance';
import ImageModels from './ImageModels';
import { SectionList } from './SectionList';
import parts from './parts.module.css';
import styles from './index.module.css';

interface SettingsProps {
  readonly section: SettingsSection;
  readonly onSelectSection: (section: SettingsSection) => void;
  readonly onBack: () => void;
  readonly themeMode: ThemeMode;
  readonly onThemeMode: (mode: ThemeMode) => void;
}

/**
 * Every setting in one place. The sections a person changes for themselves
 * come first; a text admin also gets the two that set up text models for
 * everyone. Controls elsewhere (the rail's theme button, the Composer's key
 * dialog, the model choice in a draft dialog) change these same settings.
 */
export default function Settings({ section, onSelectSection, onBack, themeMode, onThemeMode }: SettingsProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // Arriving from a TextModelNote's "Set up text models" lands focus here.
  useEffect(() => {
    if (!takeSettingsArrivalFocus()) return;
    const heading = headingRef.current;
    runWhenReachable(() => { heading?.focus(); }, heading);
  }, []);
  const probe = useTextProviders();
  const admin = useTextAdminState();
  const models = useTextModels();
  const providers = probe.data?.providers;

  // One render snapshot: the list follows the press at once, the content
  // swaps in a Transition through its part boundary. Shared setup gives way
  // to the empty state while no model is listed.
  const noModels = models.data?.models.length === 0;
  const liveSnapshot = useMemo(() => ({ section, noModels }), [section, noModels]);
  const snapshot = useDeferredValue(liveSnapshot);
  const goToProviders = admin === 'yes' ? () => { onSelectSection('providers'); } : undefined;

  const shared = (content: () => ReactNode): ReactNode => {
    // 'no' is on its way out: useUrlState moves the person to their own Text models.
    if (admin === 'pending' || admin === 'no') return <LoadingState label="Loading settings" />;
    if (admin === 'error') return <ErrorState message="Couldn’t load the text models." onRetry={() => { void probe.refetch(); }} />;
    return content();
  };

  const content = (): ReactNode => {
    switch (snapshot.section) {
      case 'image-models':
        return <ImageModels />;
      case 'text-models':
        // The empty state tells an admin and everyone else different things.
        if (snapshot.noModels && (admin === 'pending' || admin === 'error')) return shared(() => null);
        return <YourPicks admin={admin === 'yes'} onGoToProviders={goToProviders} />;
      case 'appearance':
        return <Appearance mode={themeMode} onMode={onThemeMode} />;
      case 'shared-setup':
        return shared(() => (snapshot.noModels
          ? <NoTextModelState admin onGoToProviders={goToProviders} />
          : <SharedSetup providers={providers ?? []} />));
      case 'providers':
        return shared(() => <Providers providers={providers ?? []} />);
    }
  };

  // The probe has not answered, or failed: the group shows only to hold the
  // section the person is already on.
  const withShared = admin === 'yes' || (admin === 'error' && isSharedSettingsSection(section));
  // An admin whose sections are missing for that reason is told, and can ask
  // again; a section that already shows the error does not repeat it.
  const accessUnknown = admin === 'error' && !isSharedSettingsSection(snapshot.section)
    && !(snapshot.section === 'text-models' && snapshot.noModels);

  return (
    <section className={styles.view} aria-labelledby={headingId}>
      <div className={styles.head} data-zone="head">
        <ManagedViewHeader heading="Settings" headingId={headingId} headingRef={headingRef} backLabel="Back to Unsorted" onBack={onBack} />
      </div>
      <div className={styles.layout}>
        <SectionList active={section} withShared={withShared} onSelect={onSelectSection} />
        {/* Keyed, so every section starts at its top. */}
        <ViewTransition key={snapshot.noModels && snapshot.section === 'shared-setup' ? 'shared-empty' : snapshot.section} default="none" enter="part-enter" exit="part-exit">
          <div className={styles.body} data-zone="body">
            <div className={styles.column}>
              {accessUnknown && (
                <p className={styles.notice} role="status">
                  Couldn’t check whether you have admin settings.{' '}
                  <button type="button" className={parts.textAction} onClick={() => { void probe.refetch(); }}>Retry</button>
                </p>
              )}
              {content()}
            </div>
          </div>
        </ViewTransition>
      </div>
    </section>
  );
}
