import { useModelResolution } from '../../hooks/useModelResolution';
import { useModelSteps } from '../../hooks/useModelSteps';
import { usePromptCondense } from '../../hooks/usePromptCondense';
import { LoadingState, StateView } from '../StateView';
import ModelResolutionSection from './ModelResolutionSection';
import ModelStepsSection from './ModelStepsSection';
import PromptCondenseSection from './PromptCondenseSection';
import { hasModelResolution, hasModelSteps, hasPromptCondense } from './settingsSections';
import styles from './SettingsPanel.module.css';

// Each section owns its own content and error state and renders nothing
// while its setting loads or when the setup has no use for it. The panel
// owns what shows when no section does: a loading state, then an empty one,
// never a blank tab. Text-model picks live in the Text models view.
export default function SettingsPanel() {
  const steps = useModelSteps();
  const resolution = useModelResolution();
  const condense = usePromptCondense();
  // A settled query without data renders its section's error state.
  const shows = [
    !steps.isPending && (steps.data === undefined || hasModelSteps(steps.data)),
    !resolution.isPending && (resolution.data === undefined || hasModelResolution(resolution.data)),
    !condense.isPending && (condense.data === undefined || hasPromptCondense(condense.data)),
  ];
  const pending = steps.isPending || resolution.isPending || condense.isPending;
  if (!shows.some(Boolean)) {
    return pending
      ? <LoadingState label="Loading settings" />
      : (
        <StateView
          title="No settings for this setup"
          body="Step counts, render resolution and prompt condensing appear here once a model that uses them is installed."
        />
      );
  }
  return (
    <div className={styles.stack}>
      <ModelStepsSection />
      <ModelResolutionSection />
      <PromptCondenseSection />
    </div>
  );
}
