# @schemd/json

Zero-dependency strict JSON IR ↔ canonical `schemd` DSL bridge built for LLM structured outputs, tool calling, and programmatic circuit generators.

[JSON schema and conversion examples](https://schemd.johnowolabiidogun.dev/packages/json) · [Machine interfaces](https://schemd.johnowolabiidogun.dev/docs/latest/machine-interfaces) · [Circuit playground](https://schemd.johnowolabiidogun.dev/playground)

Requires `@schemd/core` (peer dependency, including the `./grammar`, `./diagnostics`, and `./format` subpaths).

Use `@schemd/core` 1.7.0 or later for `fence.standard` (`ieee` or `iec`). With core 1.6.x, omit the field. Validation and compilation report an issue at `/fence/standard` and `schemdToJson` throws before an explicit component override can be lost.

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

## Directed references

Use `annotations` on a document or inside a subcircuit with `@schemd/json` 0.2.0
and `@schemd/core` 1.10.0 or later. Core exposes this capability through
`SCHEMATIC_LANGUAGE_DESCRIPTOR.annotation` (grammar revision 2).
Older compilers still accept existing documents and report an issue at the
annotation array's JSON pointer if you supply it.

```json
{
  "components": [{ "kind": "resistor", "id": "R1", "at": { "x": 150, "y": 120 } }],
  "annotations": [
    { "quantity": "voltage", "from": "R1.in", "to": "R1.out", "style": "signs", "label": "V_R" },
    { "quantity": "current", "from": "R1.out", "to": "R1.in", "pos": "mid" }
  ]
}
```

Voltage is positive at `from`. Current points toward `to` and must follow a
unique direct connection when the terminals belong to different parts.
Omit `label` to draw just the reference. `schemdToJson` expands subcircuits,
resolves aliases and preserves the effective direction, placement and colour.

## API

- `validateSchemdJson(input)` — returns JSON-pointer-addressed validation issues (`/components/0/options/type`, etc.).
- `jsonToSchemd(input, options?)` — validates and lowers to canonical `schemd` DSL + `SchematicFence`.
- `schemdToJson(source, fence?)` — parses `schemd` DSL into its flattened canonical JSON IR.
- `compileSchemdJson(input, options?)` — validates, lowers, compiles to SVG, and audits netlist, DRC rules, and label overlaps.
- `getSchemdJsonSchema()` — returns the Draft 2020-12 JSON Schema derived from `@schemd/core/grammar`.

## Development and releases

Use Node.js 24 or newer and Bun 1.5.0. Run `bun ci`, `bun run check`, `bun run build`,
`bun run test:coverage` and `node scripts/check-package.mjs` to verify a checkout.

Push a tag matching the manifest (for example, `v0.1.1`) on a commit from `main`
with a corresponding changelog section. GitHub Actions tests the installed package
on Linux x64, Linux ARM64, Intel macOS and Windows x64 with Node.js 24 and 26.
All eight combinations must pass before `Verify` can succeed. After verification,
`ci.yml` publishes the tarball via npm trusted publishing and creates a GitHub release.

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
for GitHub Actions with organization `schemd`, repository `json` and workflow
filename `ci.yml`. Leave the environment blank and allow direct `npm publish`.
