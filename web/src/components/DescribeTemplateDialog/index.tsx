import { TEMPLATE_DESCRIPTION_MAX_CHARS } from '@atelier/shared/prompt-limits';
import type { TaskModelChoice } from '../../hooks/useTaskModelChoice';
import { DescribeDialog } from '../DescribeDialog';
import { ModelFields } from '../DescribeDialog/ModelFields';

interface DescribeTemplateDialogProps {
  mode: 'seed' | 'rework' | 'clarify';
  question: string | null;
  busy: boolean;
  error?: string | null;
  /** A neutral note about the last answer (it changed nothing). */
  notice?: string | null;
  /** The rework field's starting text (the last instructions); other modes ignore it. */
  initialText?: string;
  /** The text model and reasoning level that write the draft (seed and rework). */
  modelChoice?: TaskModelChoice;
  onSubmit: (description: string) => void;
  onCancel: () => void;
}

const SEED_TITLE = 'Describe the template';
// What goes to the text model beyond the description.
const SENT = 'The model also gets the names and a few options of your variable lists.';

const REWORK_TITLE = 'Rework the template';

const CLARIFY_TITLE = 'One more thing';

export default function DescribeTemplateDialog({
  mode,
  question,
  busy,
  error = null,
  notice = null,
  initialText,
  modelChoice,
  onSubmit,
  onCancel,
}: DescribeTemplateDialogProps) {
  const fields = modelChoice !== undefined && mode !== 'clarify'
    ? <ModelFields choice={modelChoice} disabled={busy} />
    : null;
  if (mode === 'rework') {
    return (
      <DescribeDialog
        title={REWORK_TITLE}
        fieldLabel="Change instructions"
        placeholder="e.g. make the lighting moodier and move the outfit into a variable"
        maxLength={TEMPLATE_DESCRIPTION_MAX_CHARS}
        submitLabel="Rework template"
        busyLabel="Reworking…"
        busy={busy}
        error={error}
        notice={notice}
        {...(initialText !== undefined ? { initialText } : {})}
        onSubmit={onSubmit}
        onCancel={onCancel}
      >
        {fields}
      </DescribeDialog>
    );
  }
  const isSeed = mode === 'seed';
  return (
    <DescribeDialog
      title={isSeed ? SEED_TITLE : CLARIFY_TITLE}
      body={isSeed ? SENT : (question ?? '')}
      fieldLabel="Template description"
      placeholder="e.g. moody noir street portrait, overcast light, 35mm"
      maxLength={TEMPLATE_DESCRIPTION_MAX_CHARS}
      submitLabel="Generate template"
      busy={busy}
      error={error}
      notice={notice}
      onSubmit={onSubmit}
      onCancel={onCancel}
    >
      {fields}
    </DescribeDialog>
  );
}
