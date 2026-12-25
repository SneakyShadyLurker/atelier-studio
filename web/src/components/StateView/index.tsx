import type { ReactNode } from 'react';
import { GrainArt, type GrainArtId } from '../GrainArt';
import buttons from '../../styles/buttons.module.css';
import styles from './index.module.css';

export interface StateViewAction {
  label: string;
  onClick: () => void;
}

interface StateViewProps {
  // Every full state shows its creature; `gathering` is the wait for a view.
  // The rail's small states carry neither.
  art?: GrainArtId;
  gathering?: boolean;
  title: ReactNode;
  body?: ReactNode;
  action?: StateViewAction;
  // Loading and static error pages should be passive; transient inline errors
  // can opt into alert semantics at their own call sites.
  role?: 'alert' | 'status';
  // Host sizing only (a dialog body or card sets its own min-height).
  className?: string | undefined;
}

// Single source of truth for the empty / error / loading presentation across
// every full-screen view (Canvas, Archive, PromptManager). Structure + styling
// live here; per-screen copy and the (contextual) art stay as props.
// Loading and error states are baked into the wrappers below so those two
// states are pixel-identical on every screen.
export function StateView({ art, gathering = false, title, body, action, role, className }: StateViewProps) {
  return (
    <div className={className ? `${styles.state} ${className}` : styles.state} {...(role ? { role } : {})}>
      {art !== undefined ? (
        <GrainArt id={art} className={styles.art} />
      ) : gathering ? (
        <div className={styles.gather} aria-hidden="true" />
      ) : null}
      <h2>{title}</h2>
      {body != null ? <p>{body}</p> : null}
      {action ? (
        <button className={`${buttons.secondary} ${styles.action}`} type="button" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

// Loading shows grain gathering, the same as LazyFallback: loading, empty and
// error speak one language.
export function LoadingState({ label }: { label: string }) {
  return <StateView gathering title={label} role="status" />;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <StateView
      art="state-error"
      title={message}
      {...(onRetry ? { action: { label: 'Retry', onClick: onRetry } } : {})}
    />
  );
}
