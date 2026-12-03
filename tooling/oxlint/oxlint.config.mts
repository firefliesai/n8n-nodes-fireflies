import { oxlintConfig } from '@firefliesai/shared-libs.oxlint-config';

export default oxlintConfig(
  {},
  {
    rules: {
      'eslint/id-length': 'off',
      'eslint/no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
      'eslint/require-await': 'off',
      'firefliesai/max-params-no-constructor': 'off',
      'perfectionist/sort-imports': 'off',
      'perfectionist/sort-named-imports': 'off',
      'unicorn/filename-case': 'off',
      'unicorn/no-array-sort': 'off',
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
      'firefliesai/curly': 'off',
      'typescript/array-type': 'off',
      'typescript/consistent-type-imports': 'off',
      'typescript/no-explicit-any': 'off',
      'typescript/no-non-null-assertion': 'off',
      'typescript/no-unnecessary-condition': 'off',
      'typescript/no-unnecessary-type-assertion': 'off',
    },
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
);
