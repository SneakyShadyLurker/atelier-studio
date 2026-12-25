import type { Page } from '@playwright/test';

/**
 * Resolves once no view transition runs. The page is not hit-testable while
 * one is prepared or played, so a pointer that arrives sooner lands on the root
 * element: nothing hovers, scrolls or drags. A busy machine stretches that
 * window past a test's next step, so aim the pointer only after this.
 */
export async function viewTransitionDone(page: Page): Promise<void> {
  await page.evaluate(async () => {
    while (document.activeViewTransition) await document.activeViewTransition.finished.catch(() => undefined);
  });
}
