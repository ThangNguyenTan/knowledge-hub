import { describe, expect, it } from 'vitest';
import {
  checkGitignoreContent,
  checkSourceContent,
  runWorkspaceHarness,
} from '../scripts/harness-check.mjs';

describe('Mechanical Invariant Harness (scripts/harness-check.mjs)', () => {
  it('passes with zero violations on the current TodayBrief workspace', () => {
    const result = runWorkspaceHarness(process.cwd());
    expect(result.checkedFiles).toBeGreaterThan(20);
    expect(result.violations).toEqual([]);
  });

  it('enforces layer boundaries across shared/, src/, and server/connectors/', () => {
    const sharedViolations = checkSourceContent(
      'shared/bad.ts',
      `import fs from 'node:fs';\nimport { x } from '../server/db/database.js';`,
    );
    expect(sharedViolations.map((v) => v.rule)).toEqual([
      'LAYER_BOUNDARY',
      'LAYER_BOUNDARY',
    ]);

    const srcViolations = checkSourceContent(
      'src/components/Bad.tsx',
      `import { db } from '../../server/db/database.js';`,
    );
    expect(srcViolations.some((v) => v.rule === 'LAYER_BOUNDARY')).toBe(true);
  });

  it('enforces strictly read-only external connectors', () => {
    const jiraPost = checkSourceContent(
      'server/connectors/jira.ts',
      `await fetch(url, { method: 'POST', body: '{}' });`,
    );
    expect(jiraPost.some((v) => v.rule === 'READ_ONLY_CONNECTOR')).toBe(true);

    const outlookMutate = checkSourceContent(
      'server/connectors/outlook.ts',
      `await fetch(url, { method: 'DELETE' });\nconst action = 'DeleteItem';`,
    );
    expect(outlookMutate.filter((v) => v.rule === 'READ_ONLY_CONNECTOR')).toHaveLength(2);
  });

  it('enforces pure deterministic scoring in shared/scoring.ts', () => {
    const violations = checkSourceContent(
      'shared/scoring.ts',
      `const r = Math.random();\nawait fetch('http://localhost');`,
    );
    expect(violations.filter((v) => v.rule === 'DETERMINISTIC_SCORING')).toHaveLength(2);
  });

  it('enforces anti-slop UI rules and bans permission-slip comments & secrets', () => {
    const uiViolations = checkSourceContent(
      'src/components/Slop.tsx',
      [
        '// @ts-ignore',
        'const c = "border-[#1E40AF] bg-gradient-to-r shadow-xl";',
        'const html = <div dangerouslySetInnerHTML={{ __html: x }} />;',
        '// TODO: wire this later',
      ].join('\n'),
    );
    const rules = uiViolations.map((v) => v.rule);
    expect(rules).toContain('NO_PERMISSION_SLIPS');
    expect(rules).toContain('ANTI_SLOP_UI');

    const secretViolations = checkSourceContent(
      'server/leak.ts',
      `const key = 'sk-abcdefghijklmnopqrstuvwxyz123456';`,
    );
    expect(secretViolations.some((v) => v.rule === 'SECRET_HYGIENE')).toBe(true);

    const gitignoreViolations = checkGitignoreContent('node_modules/\n');
    expect(gitignoreViolations.some((v) => v.rule === 'SECRET_HYGIENE')).toBe(true);
  });
});
