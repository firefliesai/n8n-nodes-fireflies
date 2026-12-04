import { oxlintConfig } from '@firefliesai/shared-libs.oxlint-config';

export default oxlintConfig({}, [
  {
    rules: {
      'eslint/id-length': 'off',
      'eslint/no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
      'eslint/require-await': 'off',
      'perfectionist/sort-imports': 'off',
      'perfectionist/sort-named-imports': 'off',
      'unicorn/filename-case': 'off',
      'unicorn/prefer-export-from': 'off',
      'unicorn/prefer-native-coercion-functions': 'off',
      'unused-imports/no-unused-vars': [
        'error',
        { args: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      'typescript/array-type': 'off',
      'typescript/consistent-type-imports': 'off',
      'typescript/no-explicit-any': 'off',
      'typescript/no-non-null-assertion': 'off',
      'typescript/no-unnecessary-condition': 'off',
      'typescript/no-unnecessary-type-assertion': 'off',
      'firefliesai/curly': 'off',
    },
  },
  {
    files: ['nodes/Fireflies/operations/cursorPagination.ts'],
    rules: { 'firefliesai/max-params-no-constructor': ['error', 5] },
  },
  {
    files: ['nodes/Fireflies/helpers/errors.ts', 'tests/operations.test.ts'],
    rules: { 'firefliesai/max-params-no-constructor': ['error', 4] },
  },
  {
    files: ['**/tests/**/*.ts'],
    rules: {
      'eslint/no-void': 'off',
      'eslint/prefer-destructuring': 'off',
      'jsdoc/require-yields': 'off',
      'regexp/no-unused-capturing-group': 'off',
      'unicorn/catch-error-name': 'off',
      'unicorn/prefer-set-has': 'off',
    },
  },
  {
    files: ['tests/schemaContract.test.ts'],
    rules: { 'unicorn/no-array-sort': 'off' },
  },
]);
