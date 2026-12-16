import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { generateTodayBrief } from './brief/generator.js';
import { SyncScheduler } from './connectors/sync-scheduler.js';
import { runIncrementalSync } from './connectors/sync-service.js';
import { TodayBriefDatabase } from './db/database.js';

const serveUi =
  process.argv.includes('--serve-ui') || process.env.TODAYBRIEF_SERVE_UI === '1';
const port = serveUi
  ? Number(process.env.WEB_PORT ?? 4810)
  : Number(process.env.PORT ?? 4811);
const dbPath = process.env.TODAYBRIEF_DB_PATH || 'data/todaybrief.db';

const db = new TodayBriefDatabase(dbPath);
let scheduler: SyncScheduler | null = null;

async function bootstrap(): Promise<void> {
  const config = db.getConnectorConfig();
  if (db.isEmpty() && config.mode === 'mock') {
    const report = await runIncrementalSync(db, { modeOverride: 'mock' });
    await generateTodayBrief(db, { writeFiles: true });
    console.log(
      `[todaybrief] Seeded mock graph: ${report.items_upserted} items, ${report.events_inserted} events (${report.events_deduplicated} deduped)`,
    );
  }

  if (serveUi) {
    scheduler = new SyncScheduler(db, async () => {
      await runIncrementalSync(db);
      const brief = await generateTodayBrief(db, { writeFiles: true });
      console.log(
        `[todaybrief] Auto-sync complete (${brief.stats.must_act_today} Must-Act-Today)`,
      );
    });
  }

  const app = createApp(db, {
    writeBriefFiles: true,
    serveStaticDist: serveUi,
    onSyncScheduleChange: (schedule) => {
      scheduler?.reschedule(schedule);
    },
  });

  const server = serve({ fetch: app.fetch, port }, (info) => {
    console.log(
      `[todaybrief] ${serveUi ? 'Production UI + API' : 'API'} listening on http://localhost:${info.port}`,
    );
  });

  scheduler?.start();

  const shutdown = (): void => {
    scheduler?.stop();
    scheduler = null;
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => {
      db.close();
      process.exit(0);
    }, 2000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[todaybrief] Fatal startup error:', err);
  process.exit(1);
});
