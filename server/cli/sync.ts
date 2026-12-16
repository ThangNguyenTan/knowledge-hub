import 'dotenv/config';
import { generateTodayBrief } from '../brief/generator.js';
import { runIncrementalSync } from '../connectors/sync-service.js';
import { TodayBriefDatabase } from '../db/database.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const modeOverride = args.includes('--live')
    ? 'live'
    : args.includes('--mock')
      ? 'mock'
      : undefined;

  const db = new TodayBriefDatabase(process.env.TODAYBRIEF_DB_PATH || 'data/todaybrief.db');
  try {
    if (reset) {
      db.resetAllData();
    }
    const report = await runIncrementalSync(db, { modeOverride });
    const brief = await generateTodayBrief(db, { writeFiles: true });

    console.log(`TodayBrief Sync (${report.mode.toUpperCase()}) @ ${report.synced_at}`);
    console.log(
      `  Items upserted: ${report.items_upserted} | Events inserted: ${report.events_inserted} | Deduplicated: ${report.events_deduplicated}`,
    );
    for (const src of report.sources) {
      console.log(`  - ${src.source.padEnd(9)} [${src.status}] ${src.detail}`);
    }
    console.log(
      `  Written: data/today_brief.json & data/today_brief.md (${brief.execution_sequence.length} Must-Act-Today items)`,
    );
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('Sync failed:', err);
  process.exit(1);
});
