# Changelog

## [0.2.0] - 2026-12-26

- Add `SchemdJsonAnnotation` and optional `annotations` arrays to documents and
  subcircuits. With `@schemd/core` 1.10.0, voltage polarity, current direction,
  placement and optional labels survive conversion between JSON and schemd.
- Match the generated schema to the installed compiler. Older core versions
  report unsupported annotations at the array's JSON pointer. Documents without
  annotations keep working across the existing `^1.6.0` peer range.

## [0.1.2] - 2026-12-25

Reject every line terminator (`\n`, `\r`, U+2028 and U+2029) in titles, labels, colors, option values and subcircuit parameters. Core ends a declaration at `\r`, so a carriage return in a color could add components that the document never declared.

Accept a color only when it is exactly one color by the rules of core, so it can no longer carry options such as `#blue [orientation=down]`. Colors inside a subcircuit may still use `{{param}}` placeholders. The `defaultColor` and `defaultTitle` options follow the same rules as the fields they replace, and their issues have an empty `path`.

Quote bracket characters (`[` and `]`) when lowering option and connection label values so values such as `V[out]` compile cleanly.

Test against the newest core 1.x in CI as well as the locked 1.6.1.

## [0.1.1] - 2026-12-13

Preserve IEEE overrides on IEC sheets during JSON conversion. Reject unsupported sheet standards on core 1.6.x so validation, compilation and the exported schema agree.

## [0.1.0]

Convert structured JSON to Schemd and back, validate documents against the schema and compile them to audited SVG.
