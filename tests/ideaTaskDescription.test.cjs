const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../lib/ideas/taskDescription.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const moduleExports = {};
vm.runInNewContext(compiled, { exports: moduleExports });
const { ideaTaskDescription } = moduleExports;

test('removes resolved names and WhatsApp LID suffixes from task text', () => {
  assert.equal(
    ideaTaskDescription('Prepare the launch plan @Shreeya@lid and review with @Aman Ai.',
      [{ name: 'Shreeya' }, { name: 'Aman Ai' }]),
    'Prepare the launch plan and review with',
  );
});

test('removes unresolved numeric and named WhatsApp IDs without changing work text', () => {
  assert.equal(
    ideaTaskDescription('Update catalogue @168951329857550@lid, then send photos @9876543210@c.us.', []),
    'Update catalogue, then send photos',
  );
});

test('retains ordinary work text when there are no mentions', () => {
  assert.equal(ideaTaskDescription('Call the vendor by Friday.', []), 'Call the vendor by Friday');
});
