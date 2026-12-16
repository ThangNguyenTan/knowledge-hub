import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE_DIRS = ['shared', 'server', 'src'];
const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs']);

const REQUIRED_GITIGNORE_ENTRIES = [
  '.env',
  '.env.*',
  'data/*.db',
  'data/*.json',
  'data/*.md',
  'data/owa-profile/',
  'data/service.pid',
  'data/service.log',
];

const SECRET_PATTERNS = [
  { name: 'AWS Access Key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub Token', re: /\bghp_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitLab Token', re: /\bglpat-[A-Za-z0-9_-]{16,}\b/ },
  { name: 'OpenAI/Bearer Key Literal', re: /['"`]sk-[A-Za-z0-9]{20,}['"`]/ },
  { name: 'Private Key Block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

const MUTATING_EXCHANGE_ACTIONS =
  /\b(CreateItem|UpdateItem|DeleteItem|MoveItem|SendItem|MarkAllItemsAsRead)\b|\/sendMail\b/;

/**
 * Deterministic static invariant checker for a single source file.
 * Exported for unit testing so every guardrail is itself verified.
 */
export function checkSourceContent(relPath, content) {
  const norm = relPath.replace(/\\/g, '/');
  const violations = [];
  const lines = content.split(/\r?\n/);

  const push = (rule, line, message) => {
    violations.push({ file: norm, line, rule, message });
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const lineText = lines[idx];

    // 1. No permission-slip suppression comments
    if (/^\s*\/\/\s*(@ts-ignore|@ts-nocheck|eslint-disable)/.test(lineText)) {
      push(
        'NO_PERMISSION_SLIPS',
        lineNum,
        'Suppression comments (@ts-ignore, @ts-nocheck, eslint-disable) are forbidden.',
      );
    }

    // 2. Secret literal hygiene
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(lineText)) {
        push('SECRET_HYGIENE', lineNum, `Potential hardcoded secret detected (${pat.name}).`);
      }
    }

    // 3. Layer boundaries
    if (norm.startsWith('shared/')) {
      if (/from\s+['"](?:[^'"]*\/)?(server|src)\//.test(lineText)) {
        push('LAYER_BOUNDARY', lineNum, 'shared/ must not import from server/ or src/.');
      }
      if (/from\s+['"]node:/.test(lineText)) {
        push('LAYER_BOUNDARY', lineNum, 'shared/ must remain runtime-agnostic (no node:* imports).');
      }
    }

    if (norm.startsWith('src/')) {
      if (/from\s+['"](?:[^'"]*\/)?server\//.test(lineText)) {
        push('LAYER_BOUNDARY', lineNum, 'src/ must not import from server/.');
      }
      if (/from\s+['"]node:/.test(lineText)) {
        push('LAYER_BOUNDARY', lineNum, 'src/ browser code must not import node:* modules.');
      }
    }

    if (norm.startsWith('server/connectors/')) {
      if (/from\s+['"](?:[^'"]*\/)?src\//.test(lineText)) {
        push('LAYER_BOUNDARY', lineNum, 'server/connectors/ must not import from src/.');
      }
    }

    // 4. Strictly read-only external connectors
    if (norm === 'server/connectors/jira.ts' || norm === 'server/connectors/bitbucket.ts') {
      if (/method\s*:\s*['"](POST|PUT|PATCH|DELETE)['"]/i.test(lineText)) {
        push(
          'READ_ONLY_CONNECTOR',
          lineNum,
          'Jira and Bitbucket connectors must only perform read-only GET requests.',
        );
      }
    }

    if (
      norm === 'server/connectors/outlook.ts' ||
      norm === 'server/connectors/owa-session.ts' ||
      norm === 'server/connectors/probe.ts'
    ) {
      if (/method\s*:\s*['"](PUT|PATCH|DELETE)['"]/i.test(lineText)) {
        push(
          'READ_ONLY_CONNECTOR',
          lineNum,
          'Outlook/probe connectors must never issue PUT, PATCH, or DELETE requests.',
        );
      }
      if (MUTATING_EXCHANGE_ACTIONS.test(lineText)) {
        push(
          'READ_ONLY_CONNECTOR',
          lineNum,
          'Mutating Exchange/Graph/OWA action detected; connectors must remain strictly read-only.',
        );
      }
    }

    // 5. Deterministic scoring purity
    if (norm === 'shared/scoring.ts') {
      if (/\bfetch\s*\(/.test(lineText) || /\bMath\.random\s*\(/.test(lineText)) {
        push(
          'DETERMINISTIC_SCORING',
          lineNum,
          'shared/scoring.ts must stay pure and deterministic (no fetch or Math.random).',
        );
      }
      if (/from\s+['"][^'"]*(server|ai)\//.test(lineText)) {
        push(
          'DETERMINISTIC_SCORING',
          lineNum,
          'shared/scoring.ts must not depend on server/ or AI modules.',
        );
      }
    }

    // 6. Anti-slop UI craft in src/components/
    if (norm.startsWith('src/components/')) {
      if (/#[0-9a-fA-F]{3,8}\b/.test(lineText)) {
        push(
          'ANTI_SLOP_UI',
          lineNum,
          'Raw hex color literal in component; use --tb-* CSS theme tokens instead.',
        );
      }
      if (/\b(shadow-xl|shadow-2xl|bg-gradient-|rounded-3xl)\b/.test(lineText)) {
        push(
          'ANTI_SLOP_UI',
          lineNum,
          'Banned AI-slop utility class (shadow-xl, shadow-2xl, bg-gradient-, rounded-3xl).',
        );
      }
      if (/\bdangerouslySetInnerHTML\b/.test(lineText)) {
        push('ANTI_SLOP_UI', lineNum, 'dangerouslySetInnerHTML is forbidden; render safe React nodes.');
      }
      if (/\bconsole\.log\s*\(/.test(lineText)) {
        push('ANTI_SLOP_UI', lineNum, 'Remove debug console.log from UI components.');
      }
      if (/\b(TODO|FIXME|HACK):/.test(lineText)) {
        push('ANTI_SLOP_UI', lineNum, 'Unresolved TODO/FIXME/HACK marker in UI component.');
      }
    }
  }

  return violations;
}

export function checkGitignoreContent(gitignoreContent) {
  const lines = new Set(
    gitignoreContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#')),
  );
  const violations = [];
  for (const required of REQUIRED_GITIGNORE_ENTRIES) {
    if (!lines.has(required)) {
      violations.push({
        file: '.gitignore',
        line: 1,
        rule: 'SECRET_HYGIENE',
        message: `Missing required .gitignore entry: ${required}`,
      });
    }
  }
  return violations;
}

function collectSourceFiles(dirPath, rootDir, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, rootDir, out);
    } else if (SOURCE_EXTS.has(path.extname(entry.name))) {
      out.push({
        full,
        rel: path.relative(rootDir, full).replace(/\\/g, '/'),
      });
    }
  }
  return out;
}

export function runWorkspaceHarness(rootDir = process.cwd()) {
  const violations = [];
  let checkedFiles = 0;

  for (const dir of SOURCE_DIRS) {
    const files = collectSourceFiles(path.join(rootDir, dir), rootDir);
    for (const f of files) {
      checkedFiles += 1;
      const content = fs.readFileSync(f.full, 'utf8');
      violations.push(...checkSourceContent(f.rel, content));
    }
  }

  const gitignorePath = path.join(rootDir, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    checkedFiles += 1;
    violations.push(...checkGitignoreContent(fs.readFileSync(gitignorePath, 'utf8')));
  } else {
    violations.push({
      file: '.gitignore',
      line: 1,
      rule: 'SECRET_HYGIENE',
      message: '.gitignore is missing.',
    });
  }

  return { violations, checkedFiles };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const { violations, checkedFiles } = runWorkspaceHarness(process.cwd());
  if (violations.length > 0) {
    console.error(`\n✖ Harness failed with ${violations.length} violation(s):\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
    }
    console.error('');
    process.exit(1);
  }
  console.log(`✔ Harness passed (${checkedFiles} files checked, 0 violations)`);
}
