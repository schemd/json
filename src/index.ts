/**
 * `@schemd/json` — strict JSON IR ↔ canonical `schemd` DSL bridge.
 *
 * Lets tool-calling and structured-output LLMs emit validated JSON objects
 * (`{ fence?, subcircuits?, components, connections, annotations }`) instead of memorizing
 * bracket syntax, then lowers deterministically to `schemd` DSL and compiles
 * through `@schemd/core`.
 *
 * Zero runtime dependencies; relies only on peer `@schemd/core`.
 *
 * @packageDocumentation
 */
import {
	compileSchematic,
	MAX_SCHEMATIC_BOUND,
	MIN_SCHEMATIC_BOUND,
	parseSchematic,
	parseSchematicColor,
	SCHEMATIC_LABEL_MODES,
	SCHEMATIC_PLACEMENT_KINDS,
	SCHEMATIC_SIGNAL_KINDS,
	SCHEMATIC_SIGNAL_MARKERS,
	UML_RELATION_KINDS,
	type CompileSchematicOptions,
	type SchematicBounds,
	type SchematicCompilation,
	type SchematicComponent,
	type SchematicDiagnostic,
	type SchematicFence,
	type SchematicLabelMode,
	type SchematicNetlist,
	type SchematicPlacement,
	type SchematicPlacementKind,
	type SchematicRoutingReport,
	type SchematicSheet,
	type SchematicSignalKind,
	type SchematicSignalMarker,
	type UmlRelationKind
} from '@schemd/core';
import {
	auditSchematic,
	type ClassifiedSchematicDiagnostic,
	type LabelOverlap
} from '@schemd/core/diagnostics';
import {
	formatComponentDeclaration,
	formatSchematicColor,
	formatSchematicNumber
} from '@schemd/core/format';
import { buildSchemdJsonSchema, SCHEMATIC_CURVE_KINDS, SCHEMATIC_LANGUAGE_DESCRIPTOR } from '@schemd/core/grammar';
import { describeComponentPorts, SCHEMATIC_COMPONENT_SCHEMAS } from '@schemd/core/schema';

/** Drafting standard supported by `fence.standard`. */
const SCHEMATIC_STANDARDS = ['ieee', 'iec'] as const;

const SUPPORTS_STANDARD = 'standard' in SCHEMATIC_LANGUAGE_DESCRIPTOR.fence.attributes;
const STANDARD_REQUIRES_CORE = 'fence.standard requires @schemd/core >= 1.7.0.';

/** Drafting standard supported by the JSON IR (`ieee` or `iec`). */
export type SchemdJsonStandard = (typeof SCHEMATIC_STANDARDS)[number];

/** Wire routing curve supported by the JSON IR. */
export type SchemdJsonCurve = (typeof SCHEMATIC_CURVE_KINDS)[number];

/** Fence metadata in JSON IR form. */
export interface SchemdJsonFence {
	readonly title?: string;
	readonly bounds?: 'auto' | SchematicBounds;
	readonly labels?: SchematicLabelMode;
	readonly standard?: SchemdJsonStandard;
}

/** One relative placement relation in JSON IR form. */
export interface SchemdJsonRelation {
	readonly kind: SchematicPlacementKind;
	readonly ref: string;
	readonly port?: string;
	readonly gap?: number;
	readonly at?: string;
}

/** Component or subcircuit-instance declaration in JSON IR form. */
export interface SchemdJsonComponent {
	readonly kind: string;
	readonly id: string;
	readonly label?: string;
	readonly at?: { readonly x: number; readonly y: number };
	readonly placement?: readonly SchemdJsonRelation[];
	readonly color?: string;
	readonly options?: Readonly<Record<string, string | number>>;
}

/** Directed connection declaration in JSON IR form. */
export interface SchemdJsonConnection {
	readonly from: string;
	readonly to: string;
	readonly color?: string;
	readonly curve?: SchemdJsonCurve;
	readonly dashed?: boolean;
	readonly signal?: SchematicSignalKind;
	readonly relation?: UmlRelationKind;
	readonly markerStart?: SchematicSignalMarker;
	readonly markerEnd?: SchematicSignalMarker;
	readonly net?: string;
	readonly width?: number;
	readonly trunk?: boolean;
	readonly label?: string;
}

/** Ordered reference terminals. The first terminal is positive for voltage. */
export type SchemdJsonAnnotation = {
	readonly from: string;
	readonly to: string;
	readonly label?: string;
	readonly color?: string;
	readonly side?: 'auto' | 'top' | 'bottom' | 'left' | 'right';
} & (
	| { readonly quantity: 'voltage'; readonly style?: 'arrow' | 'signs'; readonly pos?: never }
	| { readonly quantity: 'current'; readonly pos?: 'before' | 'mid' | 'after'; readonly style?: never }
);

// Describe the additive core capability locally so emitted declarations and
// runtime imports still work against the 1.6 peer floor.
const annotationSchema = (SCHEMATIC_LANGUAGE_DESCRIPTOR as {
	readonly annotation?: {
		readonly sides: readonly string[];
		readonly styles: readonly string[];
		readonly positions: readonly string[];
		readonly prepositions: Readonly<Record<'voltage' | 'current', string>>;
	};
}).annotation;

type ParsedAnnotation = {
	readonly label: string;
	readonly side: NonNullable<SchemdJsonAnnotation['side']>;
	readonly from: { componentId: string; port: string };
	readonly to: { componentId: string; port: string };
	readonly color: SchematicComponent['color'];
} & (
	| { readonly quantity: 'voltage'; readonly style: NonNullable<SchemdJsonAnnotation['style']> }
	| { readonly quantity: 'current'; readonly pos: NonNullable<SchemdJsonAnnotation['pos']> }
);

/** Reusable subcircuit block definition in JSON IR form. */
export interface SchemdJsonSubcircuit {
	readonly name: string;
	readonly params?: Readonly<Record<string, string | null>>;
	readonly components: readonly SchemdJsonComponent[];
	readonly connections?: readonly SchemdJsonConnection[];
	readonly annotations?: readonly SchemdJsonAnnotation[];
	readonly expose?: Readonly<Record<string, string>>;
}

/** Canonical top-level JSON IR document. */
export interface SchemdJsonDocument {
	readonly fence?: SchemdJsonFence;
	readonly subcircuits?: readonly SchemdJsonSubcircuit[];
	readonly components: readonly SchemdJsonComponent[];
	readonly connections?: readonly SchemdJsonConnection[];
	readonly annotations?: readonly SchemdJsonAnnotation[];
}

/** One JSON-pointer-addressed validation issue. */
export interface SchemdJsonIssue {
	readonly path: string;
	readonly message: string;
}

/** Options controlling JSON → DSL conversion. */
export interface JsonToSchemdOptions {
	/** Default color applied when a declaration omits `color`. Default: `'#slate'`. */
	readonly defaultColor?: string;
	/** Default diagram title when `fence.title` is omitted. Default: `'Schematic'`. */
	readonly defaultTitle?: string;
}

/** Result of converting JSON IR to `schemd` DSL. */
export type SchemdJsonConversion =
	| { readonly ok: false; readonly issues: readonly SchemdJsonIssue[] }
	| {
			readonly ok: true;
			readonly source: string;
			readonly fence: SchematicFence & { readonly standard?: SchemdJsonStandard };
			readonly issues: readonly [];
	  };

/** Result of validating, lowering, compiling, and auditing a JSON IR document. */
export type SchemdJsonCompilation =
	| {
			readonly ok: false;
			readonly source?: string;
			readonly fence?: SchematicFence & { readonly standard?: SchemdJsonStandard };
			readonly issues: readonly SchemdJsonIssue[];
			readonly diagnostics: readonly ClassifiedSchematicDiagnostic[];
	  }
	| {
			readonly ok: true;
			readonly source: string;
			readonly fence: SchematicFence & { readonly standard?: SchemdJsonStandard };
			readonly svg: string;
			readonly sheet: SchematicSheet;
			readonly netlist: SchematicNetlist;
			readonly rules: readonly SchematicDiagnostic[];
			readonly labelOverlaps: readonly LabelOverlap[];
			readonly routing: SchematicRoutingReport;
			readonly placements: readonly SchematicPlacement[];
			readonly metrics: SchematicCompilation['metrics'];
			readonly issues: readonly [];
			readonly diagnostics: readonly [];
	  };

const IDENT_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
const PORT_RE = /^[A-Za-z][A-Za-z0-9_+-]*$/;
const ENDPOINT_RE = /^[A-Za-z][A-Za-z0-9_-]*\.[A-Za-z][A-Za-z0-9_+-]*$/;
const NET_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const OPT_KEY_RE = /^[a-z][a-z0-9-]*$/;
/** Every ECMAScript line terminator. Core ends a declaration at `\r` as well as `\n`. */
const LINE_END_RE = /[\n\r\u2028\u2029]/;
const PLACEHOLDER_RE = /\{\{[A-Za-z][A-Za-z0-9_-]*\}\}/g;
/** Shape of a color whose placeholders have been replaced by `x`. */
const COLOR_TEMPLATE_RE = /^(?:#?[A-Za-z0-9-]+|(?:rgb|hsl)a?\([^()[\]"]*\))$/i;
const COLOR_MESSAGE = 'must be one color: #name, a hex color, rgb(...) or hsl(...).';
const TITLE_MESSAGE = 'must be a non-empty single-line string up to 256 characters.';

const DOC_KEYS = new Set(['fence', 'subcircuits', 'components', 'connections', 'annotations']);
const FENCE_KEYS = new Set(['title', 'bounds', 'labels', 'standard']);
const BOUNDS_KEYS = new Set(['width', 'height']);
const SUB_KEYS = new Set(['name', 'params', 'components', 'connections', 'annotations', 'expose']);
const COMP_KEYS = new Set(['kind', 'id', 'label', 'at', 'placement', 'color', 'options']);
const POINT_KEYS = new Set(['x', 'y']);
const REL_KEYS = new Set(['kind', 'ref', 'port', 'gap', 'at']);
const ANNO_KEYS = new Set(['quantity', 'from', 'to', 'color', 'label', 'side', 'style', 'pos']);
const CONN_KEYS = new Set(['from', 'to', 'color', 'curve', 'dashed', 'signal', 'relation', 'markerStart', 'markerEnd', 'net', 'width', 'trunk', 'label']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const includes = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && list.includes(value as T);
const isLine = (v: unknown): v is string => typeof v === 'string' && !LINE_END_RE.test(v);
const isQuotable = (v: unknown): v is string => isLine(v) && !v.includes('"');
const isTitle = (v: unknown): v is string => isLine(v) && v.trim() !== '' && v.length <= 256;

/**
 * Check for exactly one color by core's own rules. Only a subcircuit body may hold
 * `{{param}}` placeholders. Core checks those colors again once it has expanded them.
 */
function isColor(value: unknown, inSubcircuit: boolean): value is string {
	if (!isLine(value)) return false;
	const template = value.replace(PLACEHOLDER_RE, 'x');
	if (inSubcircuit && template !== value) return COLOR_TEMPLATE_RE.test(template.trim());
	try {
		parseSchematicColor(value);
		return true;
	} catch {
		return false;
	}
}

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>, base: string, issues: SchemdJsonIssue[]): void {
	for (const key of Object.keys(obj)) {
		if (!allowed.has(key)) issues.push({ path: `${base}/${key}`, message: `Unknown property "${key}".` });
	}
}

function validateRelation(raw: unknown, path: string, issues: SchemdJsonIssue[]): void {
	if (!isRecord(raw)) {
		issues.push({ path, message: 'Placement relation must be an object.' });
		return;
	}
	rejectUnknownKeys(raw, REL_KEYS, path, issues);
	if (!includes(SCHEMATIC_PLACEMENT_KINDS, raw.kind)) {
		issues.push({ path: `${path}/kind`, message: `kind must be one of: ${SCHEMATIC_PLACEMENT_KINDS.join(', ')}.` });
	}
	if (typeof raw.ref !== 'string' || !IDENT_RE.test(raw.ref)) {
		issues.push({ path: `${path}/ref`, message: 'ref must be a valid component identifier.' });
	}
	if (raw.port !== undefined && (typeof raw.port !== 'string' || !PORT_RE.test(raw.port))) {
		issues.push({ path: `${path}/port`, message: 'port must be a valid port identifier.' });
	}
	const isAlign = raw.kind === 'aligned-x' || raw.kind === 'aligned-y';
	if (raw.gap !== undefined) {
		if (isAlign) issues.push({ path: `${path}/gap`, message: 'Alignment relations do not accept gap.' });
		else if (!isFiniteNum(raw.gap) || raw.gap < 0) issues.push({ path: `${path}/gap`, message: 'gap must be a non-negative finite number.' });
	}
	if (raw.at !== undefined) {
		if (!isAlign) issues.push({ path: `${path}/at`, message: 'Only aligned-x and aligned-y accept at.' });
		else if (typeof raw.at !== 'string' || !PORT_RE.test(raw.at)) issues.push({ path: `${path}/at`, message: 'at must be a valid port identifier.' });
	}
}

function validateComponent(raw: unknown, path: string, subcircuitNames: ReadonlySet<string>, inSubcircuit: boolean, issues: SchemdJsonIssue[]): void {
	if (!isRecord(raw)) {
		issues.push({ path, message: 'Component must be an object.' });
		return;
	}
	rejectUnknownKeys(raw, COMP_KEYS, path, issues);
	const isSub = typeof raw.kind === 'string' && subcircuitNames.has(raw.kind);
	const isBuiltin = typeof raw.kind === 'string' && Object.hasOwn(SCHEMATIC_COMPONENT_SCHEMAS, raw.kind);
	if (!isBuiltin && !isSub) {
		issues.push({ path: `${path}/kind`, message: `Unknown component kind "${String(raw.kind)}".` });
	}
	if (typeof raw.id !== 'string' || !IDENT_RE.test(raw.id)) {
		issues.push({ path: `${path}/id`, message: 'id must match ^[A-Za-z][A-Za-z0-9_-]*$.' });
	}
	if (raw.label !== undefined) {
		if (!isQuotable(raw.label)) {
			issues.push({ path: `${path}/label`, message: 'label must be a single-line string without double quotes.' });
		} else if (isSub) {
			issues.push({ path: `${path}/label`, message: 'Subcircuit instances cannot declare a label.' });
		}
	}
	if (raw.at !== undefined && raw.placement !== undefined) {
		issues.push({ path, message: 'Specify either at or placement, not both.' });
	}
	if (raw.at !== undefined) {
		if (!isRecord(raw.at)) issues.push({ path: `${path}/at`, message: 'at must be { x, y }.' });
		else {
			rejectUnknownKeys(raw.at, POINT_KEYS, `${path}/at`, issues);
			if (!isFiniteNum(raw.at.x)) issues.push({ path: `${path}/at/x`, message: 'x must be a finite number.' });
			if (!isFiniteNum(raw.at.y)) issues.push({ path: `${path}/at/y`, message: 'y must be a finite number.' });
		}
	} else if (isSub) {
		issues.push({ path: `${path}/at`, message: 'Subcircuit instances require explicit at coordinates.' });
	}
	if (raw.placement !== undefined) {
		if (!Array.isArray(raw.placement) || raw.placement.length === 0) {
			issues.push({ path: `${path}/placement`, message: 'placement must be a non-empty array of relations.' });
		} else {
			for (let i = 0; i < raw.placement.length; i += 1) validateRelation(raw.placement[i], `${path}/placement/${i}`, issues);
		}
	}
	if (raw.color !== undefined) {
		if (!isColor(raw.color, inSubcircuit)) {
			issues.push({ path: `${path}/color`, message: `color ${COLOR_MESSAGE}` });
		} else if (isSub) {
			issues.push({ path: `${path}/color`, message: 'Subcircuit instances cannot declare a color.' });
		}
	}
	if (raw.options !== undefined) {
		if (!isRecord(raw.options)) {
			issues.push({ path: `${path}/options`, message: 'options must be a key-value object.' });
		} else {
			const stringOpts: Record<string, string> = {};
			let optsOk = true;
			for (const [k, v] of Object.entries(raw.options)) {
				if (!OPT_KEY_RE.test(k) && !isSub) {
					issues.push({ path: `${path}/options/${k}`, message: `Invalid option key "${k}".` });
					optsOk = false;
				} else if (isSub && !IDENT_RE.test(k)) {
					issues.push({ path: `${path}/options/${k}`, message: `Invalid parameter name "${k}".` });
					optsOk = false;
				}
				if (typeof v !== 'string' && !isFiniteNum(v)) {
					issues.push({ path: `${path}/options/${k}`, message: 'Option value must be a string or finite number.' });
					optsOk = false;
				} else {
					const str = String(v);
					if (!isQuotable(str)) {
						issues.push({ path: `${path}/options/${k}`, message: 'Option value cannot contain quotes or line breaks.' });
						optsOk = false;
					} else {
						stringOpts[k] = str;
					}
				}
			}
			if (isBuiltin && optsOk) {
				try {
					describeComponentPorts(raw.kind as string, stringOpts);
				} catch (error) {
					issues.push({ path: `${path}/options`, message: (error as Error).message });
				}
			}
		}
	} else if (isBuiltin && raw.kind === 'ic') {
		issues.push({ path: `${path}/options`, message: 'An IC must declare at least one pin side (left, right, top, or bottom).' });
	}
}

function validateReference(raw: Record<string, unknown>, path: string, inSubcircuit: boolean, issues: SchemdJsonIssue[]): void {
	if (typeof raw.from !== 'string' || !ENDPOINT_RE.test(raw.from)) {
		issues.push({ path: `${path}/from`, message: 'from must be of the form ID.port.' });
	}
	if (typeof raw.to !== 'string' || !ENDPOINT_RE.test(raw.to)) {
		issues.push({ path: `${path}/to`, message: 'to must be of the form ID.port.' });
	}
	if (raw.color !== undefined && !isColor(raw.color, inSubcircuit)) {
		issues.push({ path: `${path}/color`, message: `color ${COLOR_MESSAGE}` });
	}
	if (raw.label !== undefined && (!isQuotable(raw.label) || raw.label.length < 1 || raw.label.length > 256)) {
		issues.push({ path: `${path}/label`, message: 'label must be a 1..256 char single-line string without quotes.' });
	}
}

function validateAnnotations(value: unknown, path: string, inSubcircuit: boolean, issues: SchemdJsonIssue[]): void {
	if (value === undefined) return;
	if (!annotationSchema) {
		issues.push({ path, message: 'Annotations require @schemd/core with directed annotation support (grammar v2).' });
		return;
	}
	if (!Array.isArray(value)) {
		issues.push({ path, message: 'annotations must be an array.' });
		return;
	}
	for (let i = 0; i < value.length; i++) {
		const a: unknown = value[i];
		const p = `${path}/${i}`;
		if (!isRecord(a)) {
			issues.push({ path: p, message: 'Annotation must be an object.' });
			continue;
		}
		rejectUnknownKeys(a, ANNO_KEYS, p, issues);
		validateReference(a, p, inSubcircuit, issues);
		if (a.quantity !== 'voltage' && a.quantity !== 'current') {
			issues.push({ path: p + '/quantity', message: 'Expected voltage or current.' });
		}
		if (a.side !== undefined && !includes(annotationSchema.sides, a.side)) {
			issues.push({ path: p + '/side', message: 'Invalid annotation side.' });
		}
		if (a.style !== undefined && (a.quantity !== 'voltage' || !includes(annotationSchema.styles, a.style))) {
			issues.push({ path: p + '/style', message: 'Only voltage accepts a style (arrow or signs).' });
		}
		if (a.pos !== undefined && (a.quantity !== 'current' || !includes(annotationSchema.positions, a.pos))) {
			issues.push({ path: p + '/pos', message: 'Only current accepts a position (before, mid or after).' });
		}
	}
}

function validateConnection(raw: unknown, path: string, inSubcircuit: boolean, issues: SchemdJsonIssue[]): void {
	if (!isRecord(raw)) {
		issues.push({ path, message: 'Connection must be an object.' });
		return;
	}
	rejectUnknownKeys(raw, CONN_KEYS, path, issues);
	validateReference(raw, path, inSubcircuit, issues);
	if (raw.curve !== undefined && !includes(SCHEMATIC_CURVE_KINDS, raw.curve)) {
		issues.push({ path: `${path}/curve`, message: `curve must be one of: ${SCHEMATIC_CURVE_KINDS.join(', ')}.` });
	}
	if (raw.dashed !== undefined && typeof raw.dashed !== 'boolean') {
		issues.push({ path: `${path}/dashed`, message: 'dashed must be a boolean.' });
	}
	if (raw.signal !== undefined && !includes(SCHEMATIC_SIGNAL_KINDS, raw.signal)) {
		issues.push({ path: `${path}/signal`, message: `signal must be one of: ${SCHEMATIC_SIGNAL_KINDS.join(', ')}.` });
	}
	if (raw.relation !== undefined && !includes(UML_RELATION_KINDS, raw.relation)) {
		issues.push({ path: `${path}/relation`, message: `relation must be one of: ${UML_RELATION_KINDS.join(', ')}.` });
	}
	if (raw.markerStart !== undefined && !includes(SCHEMATIC_SIGNAL_MARKERS, raw.markerStart)) {
		issues.push({ path: `${path}/markerStart`, message: `markerStart must be one of: ${SCHEMATIC_SIGNAL_MARKERS.join(', ')}.` });
	}
	if (raw.markerEnd !== undefined && !includes(SCHEMATIC_SIGNAL_MARKERS, raw.markerEnd)) {
		issues.push({ path: `${path}/markerEnd`, message: `markerEnd must be one of: ${SCHEMATIC_SIGNAL_MARKERS.join(', ')}.` });
	}
	if (raw.net !== undefined && (typeof raw.net !== 'string' || !NET_RE.test(raw.net))) {
		issues.push({ path: `${path}/net`, message: 'net must be a valid identifier (1..64 chars).' });
	}
	if (raw.width !== undefined && (!Number.isInteger(raw.width) || (raw.width as number) < 1 || (raw.width as number) > 256)) {
		issues.push({ path: `${path}/width`, message: 'width must be an integer from 1 through 256.' });
	}
	if (raw.trunk !== undefined && typeof raw.trunk !== 'boolean') {
		issues.push({ path: `${path}/trunk`, message: 'trunk must be a boolean.' });
	}
}

/** Validate an unknown value against the strict `schemd` JSON IR contract. */
export function validateSchemdJson(input: unknown): readonly SchemdJsonIssue[] {
	const issues: SchemdJsonIssue[] = [];
	if (!isRecord(input)) return [{ path: '', message: 'Document must be a JSON object.' }];
	rejectUnknownKeys(input, DOC_KEYS, '', issues);

	if (input.fence !== undefined) {
		if (!isRecord(input.fence)) issues.push({ path: '/fence', message: 'fence must be an object.' });
		else {
			rejectUnknownKeys(input.fence, FENCE_KEYS, '/fence', issues);
			if (input.fence.title !== undefined && !isTitle(input.fence.title)) {
				issues.push({ path: '/fence/title', message: `title ${TITLE_MESSAGE}` });
			}
			if (input.fence.bounds !== undefined && input.fence.bounds !== 'auto') {
				if (!isRecord(input.fence.bounds)) {
					issues.push({ path: '/fence/bounds', message: 'bounds must be "auto" or { width, height }.' });
				} else {
					rejectUnknownKeys(input.fence.bounds, BOUNDS_KEYS, '/fence/bounds', issues);
					for (const dim of ['width', 'height'] as const) {
						const v = input.fence.bounds[dim];
						if (!Number.isInteger(v) || (v as number) < MIN_SCHEMATIC_BOUND || (v as number) > MAX_SCHEMATIC_BOUND) {
							issues.push({ path: `/fence/bounds/${dim}`, message: `${dim} must be an integer in ${MIN_SCHEMATIC_BOUND}..${MAX_SCHEMATIC_BOUND}.` });
						}
					}
				}
			}
			if (input.fence.labels !== undefined && !includes(SCHEMATIC_LABEL_MODES, input.fence.labels)) {
				issues.push({ path: '/fence/labels', message: `labels must be one of: ${SCHEMATIC_LABEL_MODES.join(', ')}.` });
			}
			if (input.fence.standard !== undefined && !SUPPORTS_STANDARD) {
				issues.push({ path: '/fence/standard', message: STANDARD_REQUIRES_CORE });
			} else if (input.fence.standard !== undefined && !includes(SCHEMATIC_STANDARDS, input.fence.standard)) {
				issues.push({ path: '/fence/standard', message: `standard must be one of: ${SCHEMATIC_STANDARDS.join(', ')}.` });
			}
		}
	}

	const subcircuitNames = new Set<string>();
	if (input.subcircuits !== undefined) {
		if (!Array.isArray(input.subcircuits)) {
			issues.push({ path: '/subcircuits', message: 'subcircuits must be an array.' });
		} else {
			for (let i = 0; i < input.subcircuits.length; i += 1) {
				const sub = input.subcircuits[i];
				const p = `/subcircuits/${i}`;
				if (!isRecord(sub)) {
					issues.push({ path: p, message: 'Subcircuit must be an object.' });
					continue;
				}
				rejectUnknownKeys(sub, SUB_KEYS, p, issues);
				if (typeof sub.name !== 'string' || !IDENT_RE.test(sub.name)) {
					issues.push({ path: `${p}/name`, message: 'Subcircuit name must be a valid identifier.' });
				} else if (Object.hasOwn(SCHEMATIC_COMPONENT_SCHEMAS, sub.name)) {
					issues.push({ path: `${p}/name`, message: `Subcircuit "${sub.name}" shadows a built-in component kind.` });
				} else if (subcircuitNames.has(sub.name)) {
					issues.push({ path: `${p}/name`, message: `Duplicate subcircuit "${sub.name}".` });
				} else {
					subcircuitNames.add(sub.name);
				}
			}
			for (let i = 0; i < input.subcircuits.length; i += 1) {
				const sub = input.subcircuits[i];
				if (!isRecord(sub)) continue;
				const p = `/subcircuits/${i}`;
				if (sub.params !== undefined) {
					if (!isRecord(sub.params)) issues.push({ path: `${p}/params`, message: 'params must be an object.' });
					else {
						for (const [k, v] of Object.entries(sub.params)) {
							if (!IDENT_RE.test(k)) issues.push({ path: `${p}/params/${k}`, message: `Invalid parameter name "${k}".` });
							if (v !== null && !isQuotable(v)) {
								issues.push({ path: `${p}/params/${k}`, message: 'Parameter default must be a single-line string without quotes, or null.' });
							}
						}
					}
				}
				if (!Array.isArray(sub.components) || sub.components.length === 0) {
					issues.push({ path: `${p}/components`, message: 'Subcircuit must declare at least one component.' });
				} else {
					for (let j = 0; j < sub.components.length; j += 1) validateComponent(sub.components[j], `${p}/components/${j}`, subcircuitNames, true, issues);
				}
				if (sub.connections !== undefined) {
					if (!Array.isArray(sub.connections)) issues.push({ path: `${p}/connections`, message: 'connections must be an array.' });
					else for (let j = 0; j < sub.connections.length; j += 1) validateConnection(sub.connections[j], `${p}/connections/${j}`, true, issues);
				}
				validateAnnotations(sub.annotations, p + '/annotations', true, issues);
				if (sub.expose !== undefined) {
					if (!isRecord(sub.expose)) issues.push({ path: `${p}/expose`, message: 'expose must be an object.' });
					else {
						for (const [k, v] of Object.entries(sub.expose)) {
							if (!PORT_RE.test(k)) issues.push({ path: `${p}/expose/${k}`, message: `Invalid exposed terminal "${k}".` });
							if (typeof v !== 'string' || !ENDPOINT_RE.test(v)) issues.push({ path: `${p}/expose/${k}`, message: 'Exposed target must be ID.port.' });
						}
					}
				}
			}
		}
	}

	if (!Array.isArray(input.components) || input.components.length === 0) {
		issues.push({ path: '/components', message: 'components must be a non-empty array.' });
	} else {
		for (let i = 0; i < input.components.length; i += 1) validateComponent(input.components[i], `/components/${i}`, subcircuitNames, false, issues);
	}
	validateAnnotations(input.annotations, '/annotations', false, issues);
	if (input.connections !== undefined) {
		if (!Array.isArray(input.connections)) issues.push({ path: '/connections', message: 'connections must be an array.' });
		else for (let i = 0; i < input.connections.length; i += 1) validateConnection(input.connections[i], `/connections/${i}`, false, issues);
	}
	return issues;
}

const fmtVal = (v: string | number): string => {
	const s = String(v);
	return s === '' || /[\s[\]]/.test(s) ? `"${s}"` : s;
};

const emitRelation = (rel: SchemdJsonRelation): string => {
	const target = rel.port === undefined ? rel.ref : `${rel.ref}.${rel.port}`;
	if (rel.kind === 'aligned-x' || rel.kind === 'aligned-y') {
		return `${rel.kind} with ${target}${rel.at === undefined ? '' : ` at ${rel.at}`}`;
	}
	return `${rel.kind} ${target}${rel.gap === undefined ? '' : ` by ${formatSchematicNumber(rel.gap)}`}`;
};

const emitComponent = (c: SchemdJsonComponent, subNames: ReadonlySet<string>, defaultColor: string): string => {
	const isSub = subNames.has(c.kind);
	if (isSub) {
		const params = c.options === undefined ? [] : Object.entries(c.options).map(([k, v]) => `${k}="${String(v)}"`);
		return `${c.kind}:${c.id} at (${formatSchematicNumber(c.at!.x)}, ${formatSchematicNumber(c.at!.y)})${params.length === 0 ? '' : ` [${params.join(' ')}]`}`;
	}
	const label = c.label === undefined || c.label === '' ? '' : ` "${c.label}"`;
	const pos =
		c.at !== undefined
			? ` at (${formatSchematicNumber(c.at.x)}, ${formatSchematicNumber(c.at.y)})`
			: c.placement !== undefined
				? ` ${c.placement.map(emitRelation).join(' ')}`
				: '';
	const opts = c.options === undefined ? [] : Object.entries(c.options).map(([k, v]) => `${k}=${fmtVal(v)}`);
	return `${c.kind}:${c.id}${label}${pos} ${c.color ?? defaultColor}${opts.length === 0 ? '' : ` [${opts.join(' ')}]`}`;
};

const DASHED_RELATIONS = new Set<UmlRelationKind>(['dependency', 'realization', 'return', 'include', 'extend']);

const emitAnnotation = (a: SchemdJsonAnnotation, defaultColor: string): string => {
	const opts = [];
	if (a.side) opts.push('side=' + a.side);
	if (a.style) opts.push('style=' + a.style);
	if (a.pos) opts.push('pos=' + a.pos);
	const label = a.label === undefined ? '' : ` "${a.label}"`;
	const prep = annotationSchema!.prepositions[a.quantity];
	return `${a.quantity}${label} ${prep} ${a.from} -> ${a.to} ${a.color ?? defaultColor}${opts.length ? ` [${opts.join(' ')}]` : ''}`;
};

const emitConnection = (cn: SchemdJsonConnection, defaultColor: string): string => {
	const tokens: string[] = [];
	if (cn.curve !== undefined && cn.curve !== 'line') tokens.push(cn.curve);
	if (cn.signal !== undefined) tokens.push(cn.signal);
	if (cn.relation !== undefined) tokens.push(cn.relation);
	if (cn.dashed === true) tokens.push('dashed');
	else if (cn.dashed === false && cn.relation !== undefined && DASHED_RELATIONS.has(cn.relation)) tokens.push('solid');
	if (cn.markerStart !== undefined && cn.markerStart !== 'none') tokens.push(`marker-start=${cn.markerStart}`);
	if (cn.markerEnd !== undefined && cn.markerEnd !== 'none') tokens.push(`marker-end=${cn.markerEnd}`);
	if (cn.net !== undefined) tokens.push(`net=${cn.net}`);
	if (cn.width !== undefined) tokens.push(`width=${cn.width}`);
	if (cn.trunk === true) tokens.push('trunk');
	if (cn.label !== undefined) tokens.push(`label=${fmtVal(cn.label)}`);
	return `${cn.from} -> ${cn.to} ${cn.color ?? defaultColor}${tokens.length === 0 ? '' : ` [${tokens.join(' ')}]`}`;
};

/** Validate and lower a JSON IR document into canonical `schemd` DSL and fence metadata. */
export function jsonToSchemd(input: unknown, options: JsonToSchemdOptions = {}): SchemdJsonConversion {
	const defaultColor = options.defaultColor ?? '#slate';
	const defaultTitle = options.defaultTitle ?? 'Schematic';
	const issues = [...validateSchemdJson(input)];
	// Options sit outside the document, so their issues carry the document's own pointer.
	if (!isColor(defaultColor, false)) issues.push({ path: '', message: `defaultColor ${COLOR_MESSAGE}` });
	if (!isTitle(defaultTitle)) issues.push({ path: '', message: `defaultTitle ${TITLE_MESSAGE}` });
	if (issues.length > 0) return { ok: false, issues };
	const doc = input as SchemdJsonDocument;
	const subNames = new Set((doc.subcircuits ?? []).map((s) => s.name));
	const blocks: string[] = [];

	for (const sub of doc.subcircuits ?? []) {
		const params =
			sub.params === undefined
				? []
				: Object.entries(sub.params).map(([k, v]) => (v === null ? k : `${k}="${v}"`));
		const header = `subcircuit ${sub.name}${params.length === 0 ? '' : ` [${params.join(' ')}]`} {`;
		const body = [
			...sub.components.map((c) => `  ${emitComponent(c, subNames, defaultColor)}`),
			...(sub.connections ?? []).map((cn) => `  ${emitConnection(cn, defaultColor)}`),
			...(sub.annotations ?? []).map((a) => `  ${emitAnnotation(a, defaultColor)}`),
			...Object.entries(sub.expose ?? {}).map(([k, v]) => `  expose ${k} = ${v}`)
		];
		blocks.push([header, ...body, '}'].join('\n'));
	}

	blocks.push(doc.components.map((c) => emitComponent(c, subNames, defaultColor)).join('\n'));
	if (doc.connections !== undefined && doc.connections.length > 0) {
		blocks.push(doc.connections.map((cn) => emitConnection(cn, defaultColor)).join('\n'));
	}

	if (doc.annotations?.length) blocks.push(doc.annotations.map((a) => emitAnnotation(a, defaultColor)).join('\n'));

	const fence: SchematicFence & { readonly standard?: SchemdJsonStandard } = {
		bounds: doc.fence?.bounds ?? 'auto',
		title: doc.fence?.title ?? defaultTitle,
		...(doc.fence?.labels === undefined ? {} : { labels: doc.fence.labels }),
		...(doc.fence?.standard === undefined ? {} : { standard: doc.fence.standard })
	};
	return { ok: true, source: `${blocks.join('\n\n')}\n`, fence, issues: [] };
}

const formatComponent: (
	component: SchematicComponent,
	options?: { readonly standard?: SchemdJsonStandard }
) => string = formatComponentDeclaration;

const parseFormattedOptions = (
	component: SchematicComponent,
	standard?: SchemdJsonStandard
): Record<string, string> | undefined => {
	const line = formatComponent(component, standard === undefined ? undefined : { standard });
	const open = line.lastIndexOf(' [');
	if (open < 0 || !line.endsWith(']')) return undefined;
	const raw = line.slice(open + 2, -1);
	const out: Record<string, string> = {};
	for (const m of raw.matchAll(/([a-z][a-z0-9-]*)=(?:"([^"]*)"|([^\s"]+))/g)) {
		out[m[1]!] = m[2] ?? m[3]!;
	}
	return out;
};

/** Parse a `schemd` DSL document into its flattened canonical JSON IR. */
export function schemdToJson(
	source: string,
	fence: SchematicFence & { readonly standard?: SchemdJsonStandard } = { bounds: 'auto', title: 'Schematic' }
): SchemdJsonDocument {
	// Older formatters discard explicit IEEE overrides before the IR can preserve them.
	if (fence.standard !== undefined && !SUPPORTS_STANDARD) throw new TypeError(STANDARD_REQUIRES_CORE);
	const doc = parseSchematic(source, fence);
	const annotations = (doc as { readonly annotations?: readonly ParsedAnnotation[] }).annotations?.map((a): SchemdJsonAnnotation => ({
		from: `${a.from.componentId}.${a.from.port}`,
		to: `${a.to.componentId}.${a.to.port}`,
		color: formatSchematicColor(a.color),
		...(a.label && { label: a.label }),
		side: a.side,
		...(a.quantity === 'voltage' ? { quantity: a.quantity, style: a.style } : { quantity: a.quantity, pos: a.pos })
	}));
	const components: SchemdJsonComponent[] = doc.components.map((c) => {
		const opts = parseFormattedOptions(c, fence.standard);
		return {
			kind: c.kind,
			id: c.id,
			...(c.label === '' ? {} : { label: c.label }),
			at: { x: c.x, y: c.y },
			color: formatSchematicColor(c.color),
			...(opts === undefined ? {} : { options: opts })
		};
	});
	const connections: SchemdJsonConnection[] = doc.connections.map((cn) => ({
		from: `${cn.from.componentId}.${cn.from.port}`,
		to: `${cn.to.componentId}.${cn.to.port}`,
		color: formatSchematicColor(cn.color),
		...(cn.curve === 'line' ? {} : { curve: cn.curve }),
		...(cn.dashed === true ? { dashed: true } : {}),
		...(cn.signalKind === undefined ? {} : { signal: cn.signalKind }),
		...(cn.relation === undefined || cn.relation === 'signal' ? {} : { relation: cn.relation }),
		...(cn.markerStart === 'none' ? {} : { markerStart: cn.markerStart }),
		...(cn.markerEnd === 'none' ? {} : { markerEnd: cn.markerEnd }),
		...(cn.net === undefined ? {} : { net: cn.net }),
		...(cn.width === undefined ? {} : { width: cn.width }),
		...(cn.trunk === undefined ? {} : { trunk: true }),
		...(cn.label === undefined ? {} : { label: cn.label })
	}));
	return {
		fence: {
			title: fence.title,
			bounds: fence.bounds ?? 'auto',
			...(fence.labels === undefined ? {} : { labels: fence.labels }),
			...(fence.standard === undefined ? {} : { standard: fence.standard })
		},
		components,
		...(connections.length === 0 ? {} : { connections }),
		...(annotations && { annotations })
	};
}

/** Validate, lower to DSL, compile to SVG, and run the full structural + label-overlap audit. */
export function compileSchemdJson(
	input: unknown,
	options: JsonToSchemdOptions & Pick<CompileSchematicOptions, 'idPrefix' | 'mode' | 'semanticHooks' | 'limits'> = {}
): SchemdJsonCompilation {
	const lowered = jsonToSchemd(input, options);
	if (!lowered.ok) return { ok: false, issues: lowered.issues, diagnostics: [] };
	const fence: SchematicFence & { readonly standard?: SchemdJsonStandard } = {
		...lowered.fence,
		...(options.limits === undefined ? {} : { limits: options.limits })
	};
	const audited = auditSchematic(lowered.source, fence);
	if (!audited.ok) {
		return { ok: false, source: lowered.source, fence, issues: [], diagnostics: audited.diagnostics };
	}
	const compiled = compileSchematic(lowered.source, {
		...fence,
		...(options.idPrefix === undefined ? {} : { idPrefix: options.idPrefix }),
		...(options.mode === undefined ? {} : { mode: options.mode }),
		...(options.semanticHooks === undefined ? {} : { semanticHooks: options.semanticHooks })
	});
	return {
		ok: true,
		source: lowered.source,
		fence,
		svg: compiled.svg,
		sheet: audited.sheet,
		netlist: audited.netlist,
		rules: audited.rules,
		labelOverlaps: audited.labelOverlaps,
		routing: audited.routing,
		placements: audited.placements,
		metrics: compiled.metrics,
		issues: [],
		diagnostics: []
	};
}

/** Return the Draft 2020-12 JSON Schema for {@link SchemdJsonDocument}. */
export function getSchemdJsonSchema(): Readonly<Record<string, unknown>> {
	return buildSchemdJsonSchema();
}
