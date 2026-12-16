import 'dotenv/config';
import { classifyJiraIssueType } from '../../shared/jira-meta.js';
import { generateTodayBrief } from '../brief/generator.js';
import { runIncrementalSync } from '../connectors/sync-service.js';
import { TodayBriefDatabase } from '../db/database.js';

async function main(): Promise<void> {
  const db = new TodayBriefDatabase(process.env.TODAYBRIEF_DB_PATH || 'data/todaybrief.db');
  try {
    const config = db.getConnectorConfig();
    if (db.isEmpty() && config.mode === 'mock') {
      await runIncrementalSync(db, { modeOverride: 'mock' });
    }
    const brief = await generateTodayBrief(db, { writeFiles: true });

    console.log('');
    console.log(`TODAYBRIEF // ${brief.date} // ${brief.sprint}`);
    console.log(
      `Mode: ${brief.mode} | Must Act: ${brief.stats.must_act_today} | PRs/Reviews: ${brief.stats.prs_and_reviews} | Waiting: ${brief.stats.waiting_blocked}`,
    );
    console.log('─'.repeat(78));

    if (brief.execution_sequence.length === 0) {
      console.log('No active Must-Act-Today items. Queue is clear.');
    } else {
      for (const step of brief.execution_sequence) {
        const rank = String(step.rank).padStart(2, '0');
        const typeInfo = classifyJiraIssueType(step.issue_type, step.is_subtask);
        const typeTag = typeInfo ? `[${typeInfo.compactLabel}] ` : '';
        console.log(
          `${rank}. [${step.score}] ${step.canonical_id.padEnd(10)} ${typeTag}${step.title}`,
        );
        console.log(`    Why: ${step.rationale}`);
        console.log(`    Tags: ${step.reasons.join(' · ')} | Link: ${step.url}`);
      }
    }

    if (brief.buckets.prs_and_reviews.length > 0) {
      console.log('\nPRs & Reviews:');
      for (const c of brief.buckets.prs_and_reviews) {
        console.log(`  - ${c.display_id.padEnd(10)} (${c.score}) ${c.title} -> ${c.primary_url}`);
      }
    }

    if (brief.buckets.waiting_blocked.length > 0) {
      console.log('\nWaiting / Blocked:');
      for (const c of brief.buckets.waiting_blocked) {
        const typeInfo = classifyJiraIssueType(c.issue_type, c.is_subtask);
        const typeTag = typeInfo ? `[${typeInfo.compactLabel}] ` : '';
        console.log(`  - ${c.display_id.padEnd(10)} (${c.score}) ${typeTag}${c.title} [${c.status}]`);
      }
    }
    console.log('');
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('Brief generation failed:', err);
  process.exit(1);
});
