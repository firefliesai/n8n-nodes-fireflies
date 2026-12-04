import n8n from 'eslint-plugin-n8n-nodes-base';
import { defineConfig } from 'oxlint';

export default defineConfig({
  categories: { correctness: 'off' },
  jsPlugins: [{ name: 'n8n-nodes-base', specifier: 'eslint-plugin-n8n-nodes-base' }],
  overrides: [
    {
      files: ['**/package.json.js'],
      rules: n8n.configs.community.rules,
    },
    {
      files: ['credentials/**/*.ts'],
      rules: {
        ...n8n.configs.credentials.rules,
        'n8n-nodes-base/cred-class-field-documentation-url-missing': 'off',
        'n8n-nodes-base/cred-class-field-documentation-url-miscased': 'off',
      },
    },
    {
      files: ['nodes/**/*.ts'],
      rules: {
        ...n8n.configs.nodes.rules,
        'n8n-nodes-base/node-execute-block-missing-continue-on-fail': 'off',
        'n8n-nodes-base/node-resource-description-filename-against-convention': 'off',
        'n8n-nodes-base/node-param-fixed-collection-type-unsorted-items': 'off',
        'n8n-nodes-base/node-param-resource-with-plural-option': 'off',
      },
    },
  ],
});
