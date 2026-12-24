// Règles de qualité du code de l'API : npm run lint (contrôlé aussi à chaque envoi sur GitHub, voir .github/workflows).
import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'uploads', 'node_modules'] },
  js.configs.recommended,
  {
    files: ['src/**/*.ts', 'prisma/**/*.ts'],
    extends: [ts.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': 'off',
      complexity: ['error', 30],
      'max-depth': ['error', 4],
    },
  },
  // Un script de données de démonstration se lit de haut en bas, comme une liste
  { files: ['prisma/**/*.ts'], rules: { complexity: 'off' } },
  {
    files: ['test/**/*.mjs', '*.mjs'],
    languageOptions: { globals: Object.fromEntries(['process', 'console', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Buffer', 'URL', 'URLSearchParams', 'FormData', 'Blob', 'Response', 'AbortSignal', 'TextDecoder', 'crypto'].map((name) => [name, 'readonly'])) },
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }] },
  },
);
