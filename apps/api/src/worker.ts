/** Build a Worker with a cache appropriate to its hosting environment. */
import { createApp, scheduled } from './app';
import { report } from './monitor';
import { D1Db, type AppContext, type Env } from './platform';

function appContext(env: Env, ctx: ExecutionContext, cache: AppContext['cache']): AppContext {
  const app: AppContext = {
    db: new D1Db(env.DB),
    cache,
    env,
    defer: (p) => ctx.waitUntil(p.catch((e) => report(app, 'Work after an answer', e))),
    isDev: env.ENVIRONMENT === 'development',
  };
  return app;
}

export function createWorker(makeCache: () => AppContext['cache']) {
  const app = createApp((c) => appContext(c.env as Env, c.executionCtx as ExecutionContext, makeCache()));
  return {
    fetch: app.fetch,
    async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
      ctx.waitUntil(scheduled(appContext(env, ctx, makeCache())));
    },
  } satisfies ExportedHandler<Env>;
}
