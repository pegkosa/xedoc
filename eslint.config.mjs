import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['src/protocol/**', 'dist/**', 'docs/protocol/**', '.test-build/**'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-explicit-any': 'error', '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
);
