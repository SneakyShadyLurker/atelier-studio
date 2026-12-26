import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { plugin } from 'bun';
import { transformSync } from 'oxc-transform-react';

GlobalRegistrator.register();

// happy-dom claims every CSS feature. Tests are not an iPhone unless they say
// so (lib/iosWebKit), and one stable object lets them.
const domCss = CSS;
Object.defineProperty(globalThis, 'CSS', {
  configurable: true,
  value: {
    escape: (value: string) => domCss.escape(value),
    supports: (...query: [string] | [string, string]) => query[0] !== '-webkit-touch-callout' && domCss.supports(...(query as [string, string])),
  },
});

// No unit test reaches the network. Components fetch on mount (the session
// media cache reads every thumbnail with `fetch`), and an unstubbed call would
// open a real connection to the page origin. A test that cares about a
// request installs its own `fetch`; everything else gets an immediate
// network-style rejection.
globalThis.fetch = (() => Promise.reject(new TypeError('fetch is not stubbed in this test'))) as unknown as typeof fetch;

// TanStack Query delivers observer updates to React from its own deferred
// batches (a `setTimeout(0)` each), outside any act scope a test holds. A fixed
// number of awaited ticks cannot reliably catch them on a loaded runner, so
// deliver every batch inside act, the way React would flush it in a browser.
// Only while the act environment is on: Testing Library turns it on for the
// tests of files that import it, and act outside it only trades one warning
// for another.
const { act } = await import('react');
const { notifyManager } = await import('@tanstack/react-query');
notifyManager.setBatchNotifyFunction((callback) => {
  if ((globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT === true) act(callback);
  else callback();
});

// Production code runs through React Compiler (vite.config.ts), but `bun test`
// does not run Vite plugins. Compile web/src with the same compiler so unit
// tests exercise the memoization the app actually ships; Bun's own
// `--react-compiler` leaves the hooks in plain `.ts` files uncompiled. Test
// files, dependencies and modules without a component or hook load as-is.
// The pattern is @vitejs/plugin-react's own.
const COMPONENT_OR_HOOK = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;
plugin({
  name: 'react-compiler',
  setup(build) {
    build.onLoad({ filter: /\/web\/src\/(?!.*\.test\.tsx?$).*\.tsx?$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      if (!COMPONENT_OR_HOOK.test(source)) return undefined;
      const { code, errors } = transformSync(path, source, { reactCompiler: { outputMode: 'client' }, jsx: { runtime: 'automatic' } });
      if (errors.length > 0) throw new Error(`${path}: ${errors.map((error) => error.message).join('; ')}`);
      return { contents: code, loader: 'js' };
    });
  },
});
