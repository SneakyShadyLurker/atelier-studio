import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../server-env';

export function isPromptLibraryAllowed(c: Context<AppEnv>): boolean {
  return c.var.config.PROMPT_LIBRARY_USERS.has(c.var.userId);
}

export const promptGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isPromptLibraryAllowed(c)) {
    return c.json({ error: 'not found' }, 404);
  }
  await next();
  return;
};
