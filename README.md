# @schemd/json

Zero-dependency strict JSON IR ↔ canonical `schemd` DSL bridge built for LLM structured outputs, tool calling, and programmatic circuit generators.

Requires `@schemd/core` (peer dependency, including the `./grammar`, `./diagnostics`, and `./format` subpaths).

## Usage

```ts
import { compileSchemdJson, getSchemdJsonSchema, jsonToSchemd, schemdToJson } from '@schemd/json';

const schema = getSchemdJsonSchema(); // Draft 2020-12 JSON Schema for tool parameters

const result = compileSchemdJson({
  fence: { title: 'RC low-pass', bounds: 'auto' },
  components: [
    { kind: 'source', id: 'V1', label: 'V_{in}', color: '#blue', options: { type: 'voltage-ac' } },
    { kind: 'resistor', id: 'R1', label: '1 k\\Omega', color: '#amber' },
    { kind: 'capacitor', id: 'C1', label: '100 nF', color: '#cyan', options: { orientation: 'down' } }
  ],
  connections: [
    { from: 'V1.positive', to: 'R1.in', color: '#blue', curve: 'ortho' },
    { from: 'R1.out', to: 'C1.in', color: '#amber', curve: 'ortho' },
    { from: 'C1.out', to: 'V1.negative', color: '#cyan', curve: 'ortho' }
  ]
});
```

## API

- `validateSchemdJson(input)` — returns JSON-pointer-addressed validation issues (`/components/0/options/type`, etc.).
- `jsonToSchemd(input, options?)` — validates and lowers to canonical `schemd` DSL + `SchematicFence`.
- `schemdToJson(source, fence?)` — parses `schemd` DSL into its flattened canonical JSON IR.
- `compileSchemdJson(input, options?)` — validates, lowers, compiles to SVG, and audits netlist, DRC rules, and label overlaps.
- `getSchemdJsonSchema()` — returns the Draft 2020-12 JSON Schema derived from `@schemd/core/grammar`.

## Development and releases

Use Node.js 24 or newer and Bun 1.4.5. Run `bun ci`, `bun run check`, `bun run build`,
`bun run test:coverage` and `node scripts/check-package.mjs` to verify a checkout.

Push a tag matching the manifest (for example, `v0.1.0`) on a commit from `main`
with a corresponding changelog section. GitHub Actions tests the installed package
on Linux, macOS and Windows with Node.js 24 and 26. After verification, `ci.yml`
publishes the verified tarball via npm trusted publishing and creates a GitHub release.

If npm needs initial authorization before trusted publishing is available, the
`v0.1.0` publish step alone accepts an optional `NPM_BOOTSTRAP_TOKEN` Actions
secret. Remove it after the first release and authorize GitHub Actions for this
repository's `ci.yml` in npm's trusted publisher settings.
