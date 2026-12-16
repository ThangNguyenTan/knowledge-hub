export interface HarnessViolation {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export function checkSourceContent(relPath: string, content: string): HarnessViolation[];
export function checkGitignoreContent(gitignoreContent: string): HarnessViolation[];
export function runWorkspaceHarness(rootDir?: string): {
  violations: HarnessViolation[];
  checkedFiles: number;
};
