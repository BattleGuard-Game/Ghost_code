import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['node_modules/**', 'tests/**', 'migrations/**', '*.config.*', 'wrangler.toml'],
  },
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        ADMIN_PATH: 'readonly',
        OTP_SECRET: 'readonly',
        EMAIL_BLIND_INDEX_SECRET: 'readonly',
      },
      parserOptions: {
        project: './tsconfig.json',
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    // Allow unused parameters in scheduled handlers (Cloudflare Workers signature requires them)
    files: ['src/cron/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  }
);