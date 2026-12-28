/** Cloudflare Workers entry point. */
import { createApp, scheduled } from './app';
import { report } from './monitor';
import { D1Db, WorkersCache, type AppContext, type Env } from './platform';

const cache = new WorkersCache();

function appContext(env: Env, ctx: ExecutionContext): AppContext {
  const app: AppContext = {
    db: new D1Db(env.DB),
    cache,
    env,
    defer: (p) => ctx.waitUntil(p.catch((e) => report(app, 'Work after an answer', e))),
    isDev: env.ENVIRONMENT === 'development',
  };
  return app;
}

const app = createApp((c) => appContext(c.env as Env, c.executionCtx as ExecutionContext));

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(scheduled(appContext(env, ctx)));
  },
} satisfies ExportedHandler<Env>;
