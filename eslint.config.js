import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'node_modules', '.work', 'art', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  ...ts.configs.strict,
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
);
