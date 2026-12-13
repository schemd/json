/** Smoke-test the actual tarball as an isolated JavaScript and TypeScript consumer. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const scratch = mkdtempSync(join(tmpdir(), 'schemd-consumer-'));
const windows = process.platform === 'win32';
const npmCommand = windows ? process.execPath : 'npm';
const npmPrefix = windows ? [join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')] : [];

function npm(args, cwd) {
  return execFileSync(npmCommand, [...npmPrefix, ...args], { cwd, encoding: 'utf8' });
}

try {
  assert.ok(existsSync(join(root, 'dist/index.js')), 'Build the package before checking its tarball.');
  const [packed] = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], root));
  writeFileSync(join(scratch, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false',
    join(scratch, packed.filename), ...process.argv.slice(2)], scratch);

  const specifiers = Object.keys(manifest.exports).map((subpath) =>
    subpath === '.' ? manifest.name : manifest.name + subpath.slice(1));
  const imports = specifiers.map((specifier, index) =>
    `import * as entry${index} from ${JSON.stringify(specifier)};\nvoid entry${index};`).join('\n');
  writeFileSync(join(scratch, 'consumer.mts'), imports);

  let smoke = `import assert from 'node:assert/strict';\n${imports}\n`;
  smoke += `const result = entry0.compileSchemdJson({
    components: [{kind: "resistor", id: "R1", color: "#amber", at: {x: 100, y: 100}}]
  });
  assert.ok(result.ok && result.svg.includes("<svg"));
  const fence = { title: 'Test', standard: 'iec' };
  const source = 'and:G1 at (100, 100) #blue [standard=ieee]';
  const schema = entry0.getSchemdJsonSchema();
  if (schema.properties.fence.properties.standard) {
    const ir = entry0.schemdToJson(source, fence);
    assert.equal(ir.components[0].options.standard, 'ieee');
    assert.equal(entry0.compileSchemdJson(ir).ok, true);
  } else {
    assert.throws(() => entry0.schemdToJson(source, fence), /1[.]7[.]0/);
  }`;
  writeFileSync(join(scratch, 'consumer.mjs'), smoke);
  execFileSync(process.execPath, [join(scratch, 'consumer.mjs')], { cwd: scratch, stdio: 'inherit' });
  execFileSync('bun', [join(scratch, 'consumer.mjs')], { cwd: scratch, stdio: 'inherit' });
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict',
    '--noEmit', '--target', 'es2022', '--module', 'nodenext', '--moduleResolution', 'nodenext',
    join(scratch, 'consumer.mts')], { cwd: scratch, stdio: 'inherit' });
  console.log(`Verified ${specifiers.length} public entries from ${packed.filename} in Node, Bun, and TypeScript.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
