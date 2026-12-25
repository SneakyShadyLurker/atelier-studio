import styles from './Mark.module.css';

/**
 * The Atelier mark: an A whose left leg is still grain and whose right leg has
 * become whole. Decorative beside the name, which names the app. The favicons
 * are the same drawing (web/art/mark.svg).
 */
export function Mark({ className }: { className?: string | undefined }) {
  return (
    <svg className={className ? `${styles.mark} ${className}` : styles.mark} viewBox="0 0 64 64" width="32" height="32" aria-hidden="true" focusable="false" data-mark="">
      <rect className={styles.ground} width="64" height="64" rx="18" />
      <path className={styles.whole} d="M32.4 13.5 47.6 49.2" />
      <g className={styles.grains}>
        <circle cx="26.7" cy="21.6" r="4.4" />
        <circle cx="22.9" cy="31.1" r="3.8" />
        <circle cx="19.2" cy="40.3" r="3.1" />
        <circle cx="16.1" cy="48.2" r="2.4" />
        <circle cx="31.6" cy="39.4" r="3.3" />
      </g>
    </svg>
  );
}
