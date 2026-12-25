import { useModelResolution } from '../../hooks/useModelResolution';
import { useModelSteps } from '../../hooks/useModelSteps';
import { LoadingState, StateView } from '../StateView';
import ModelResolutionSection from './ModelResolutionSection';
import ModelStepsSection from './ModelStepsSection';
import { hasModelResolution, hasModelSteps } from './settingsSections';
import styles from './SettingsPanel.module.css';

// Each section owns its own content and error state and renders nothing
// while its setting loads or when the setup has no use for it. The panel
// owns what shows when no section does: a loading state, then an empty one,
// never a blank tab. Text-model picks live in the Text models view.
export default function SettingsPanel() {
  const steps = useModelSteps();
  const resolution = useModelResolution();
  // A settled query without data renders its section's error state.
  const shows = [
    !steps.isPending && (steps.data === undefined || hasModelSteps(steps.data)),
    !resolution.isPending && (resolution.data === undefined || hasModelResolution(resolution.data)),
  ];
  const pending = steps.isPending || resolution.isPending;
  if (!shows.some(Boolean)) {
    return pending
      ? <LoadingState label="Loading settings" />
      : (
        <StateView
          art="empty-settings"
          title="No settings for this setup"
          body="Step counts and render resolution appear here once a model that uses them is installed."
        />
      );
  }
  return (
    <div className={styles.stack}>
      <ModelStepsSection />
      <ModelResolutionSection />
    </div>
  );
}
