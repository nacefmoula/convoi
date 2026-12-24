// Contrôle du code (`npm run lint`, 0 erreur attendue) : types, promesses oubliées, règles des hooks React, accessibilité.
// ESLint reste en 9 : `eslint-plugin-jsx-a11y` n'accepte pas encore la version 10.
import js from '@eslint/js';
import a11y from 'eslint-plugin-jsx-a11y';
import hooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist']),
  {
    files: ['src/**/*.{ts,tsx}', 'vite.config.ts'],
    extends: [js.configs.recommended, ts.configs.recommendedTypeChecked, hooks.configs.flat.recommended, a11y.flatConfigs.recommended],
    languageOptions: { globals: globals.browser, parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      // Un champ mis de côté pour ne pas l'envoyer : `({ x: _x, ...reste })`
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      // Une étiquette qui entoure un champ d'Ant Design le nomme aussi
      'jsx-a11y/label-has-associated-control': ['error', { controlComponents: ['InputNumber'], depth: 3 }],
      // Interdit sur un champ de la page ; un menu qui s'ouvre, lui, doit recevoir le focus (flèches du clavier)
      'jsx-a11y/no-autofocus': ['error', { ignoreNonDOM: true }],
    },
  },
  {
    files: ['test/**/*.mjs', 'eslint.config.js'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node, document: 'writable', location: 'writable' } },
  },
);
