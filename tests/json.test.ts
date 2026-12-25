import { parseSchematic } from '@schemd/core';
import { describe, expect, it, vi } from 'vitest';
import {
	compileSchemdJson,
	getSchemdJsonSchema,
	jsonToSchemd,
	schemdToJson,
	validateSchemdJson
} from '../src/index.js';

describe('@schemd/json', () => {
	it('returns Draft 2020-12 JSON Schema matching the IR contract', () => {
		const schema = getSchemdJsonSchema();
		expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
		expect(schema.title).toBe('SchemdDocumentIR');
	});

	it('lowers and compiles relative, drafted, subcircuit, and rich UML/signal JSON documents', () => {
		const compiled = compileSchemdJson(
			{
				fence: { title: 'Divider', bounds: 'auto', labels: 'both' },
				subcircuits: [
					{
						name: 'pair',
						params: { top: '10 k\\Omega', bot: null },
						components: [
							{ kind: 'resistor', id: 'RT', label: '{{top}}', at: { x: 0, y: 0 }, color: '#amber', options: { orientation: 'down' } },
							{ kind: 'resistor', id: 'RB', label: '{{bot}}', placement: [{ kind: 'below', ref: 'RT', gap: 60 }], color: '#amber', options: { orientation: 'down' } }
						],
						connections: [{ from: 'RT.out', to: 'RB.in', color: '#amber', curve: 'ortho' }],
						expose: { in: 'RT.in', mid: 'RT.out', out: 'RB.out' }
					},
					{
						name: 'plain',
						components: [{ kind: 'resistor', id: 'R0', at: { x: 0, y: 0 } }],
						expose: { a: 'R0.in' }
					}
				],
				components: [
					{ kind: 'source', id: 'V1', label: '5 V', at: { x: 80, y: 160 }, color: '#blue', options: { type: 'battery' } },
					{ kind: 'pair', id: 'U1', at: { x: 260, y: 100 }, options: { bot: '22 k\\Omega' } },
					{ kind: 'plain', id: 'U2', at: { x: 760, y: 100 } },
					{ kind: 'junction', id: 'J1', placement: [{ kind: 'right-of', ref: 'V1', port: 'positive' }, { kind: 'aligned-y', ref: 'V1', port: 'positive', at: 'node' }] },
					{ kind: 'resistor', id: 'R9', label: '1 k', options: { type: 'fixed' } },
					{ kind: 'class', id: 'C1', label: 'A', at: { x: 80, y: 500 }, options: { attributes: 'x: int' } },
					{ kind: 'class', id: 'C2', label: 'B', at: { x: 380, y: 500 } },
					{ kind: 'port', id: 'P1', label: 'IN', at: { x: 80, y: 660 }, options: { width: 8 } },
					{ kind: 'port', id: 'P2', label: 'OUT', at: { x: 320, y: 660 }, options: { width: 8 } }
				],
				connections: [
					{ from: 'V1.positive', to: 'J1.node', color: '#blue', curve: 'ortho', signal: 'electrical', net: 'VIN', markerStart: 'dot', markerEnd: 'arrow', label: 'supply rail' },
					{ from: 'J1.node', to: 'U1.in', curve: 'ortho', trunk: true },
					{ from: 'V1.negative', to: 'U1.out', curve: 'ortho' },
					{ from: 'U1.mid', to: 'R9.in', curve: 'ortho' },
					{ from: 'C1.right', to: 'C2.left', relation: 'dependency', dashed: false, curve: 'bezier' },
					{ from: 'C2.right', to: 'U2.a', curve: 'ortho', dashed: true },
					{ from: 'P1.out', to: 'P2.in', curve: 'ortho', width: 8 }
				]
			},
			{ mode: 'full', idPrefix: 'doc', semanticHooks: ['nodes', 'wires'], limits: { routingAttempts: 12 } }
		);

		expect(compiled.ok).toBe(true);
		if (compiled.ok) {
			expect(compiled.svg).toContain('<svg');
			expect(compiled.netlist.nodes.length).toBeGreaterThan(5);
			expect(compiled.diagnostics).toEqual([]);
			expect(compiled.issues).toEqual([]);
		}

		// Minimal JSON with valid fixed bounds, subcircuit without expose, no connections, empty option value, and explicit alignment without `at`.
		const minimal = jsonToSchemd({
			fence: { bounds: { width: 640, height: 400 } },
			subcircuits: [{ name: 'solo', components: [{ kind: 'resistor', id: 'S1', at: { x: 0, y: 0 } }] }],
			components: [
				{ kind: 'solo', id: 'U0', at: { x: 400, y: 100 } },
				{ kind: 'qgate', id: 'Q1', label: '', at: { x: 100, y: 100 }, options: { parameter: '' } },
				{ kind: 'resistor', id: 'R1', placement: [{ kind: 'aligned-x', ref: 'Q1' }, { kind: 'below', ref: 'Q1', gap: 100 }] }
			]
		});
		expect(minimal.ok).toBe(true);
		if (minimal.ok) {
			expect(minimal.fence).toEqual({ bounds: { width: 640, height: 400 }, title: 'Schematic' });
			expect(minimal.source).toContain('parameter=""');
			expect(minimal.source).toContain('aligned-x with Q1');
		}
	});

	it('round-trips schemd DSL through schemdToJson and back', () => {
		const source = [
			'resistor:R1 "1 k" at (80, 100) #amber [type=variable orientation=down]',
			'resistor:R2 at (260, 100) #blue',
			'class:A "A" at (80, 300) #slate',
			'class:B "B" at (320, 300) #slate',
			'port:P1 "P1" at (80, 460) #cyan [width=4]',
			'port:P2 "P2" at (280, 460) #cyan [width=4]',
			'',
			'R1.out -> R2.in #amber [ortho dashed electrical net=N1 marker-start=dot marker-end=arrow label="sig"]',
			'R2.in -> R1.in #amber [ortho trunk]',
			'A.right -> B.left #slate [line association]',
			'P1.out -> P2.in #cyan [line width=4]'
		].join('\n');
		const ir = schemdToJson(source, { title: 'RT', labels: 'both' });
		expect(ir.components[0]?.options).toMatchObject({ type: 'variable', orientation: 'down' });
		expect(ir.components[1]?.label).toBeUndefined();
		expect(ir.connections).toHaveLength(4);

		const lowered = jsonToSchemd(ir);
		expect(lowered.ok).toBe(true);
		if (lowered.ok) {
			const recompiled = compileSchemdJson(ir);
			expect(recompiled.ok).toBe(true);
		}

		const noConns = schemdToJson('resistor:R1 at (80, 80) #amber');
		expect(noConns.connections).toBeUndefined();
	});

	it('validates, forwards, and round-trips fence.standard (ieee and iec)', () => {
		const iecDoc = {
			fence: { title: 'IEC Gate Sheet', bounds: 'auto' as const, standard: 'iec' as const },
			components: [
				{ kind: 'and', id: 'G1', at: { x: 100, y: 100 }, options: { standard: 'ieee' } },
				{ kind: 'and', id: 'G2', at: { x: 300, y: 100 } },
				{ kind: 'resistor', id: 'R1', label: '10 k', at: { x: 500, y: 100 } }
			]
		};
		const source = 'and:G1 at (100, 100) #blue [standard=ieee]\nand:G2 at (300, 100) #blue';
		const schema = getSchemdJsonSchema() as { properties: { fence: { properties: Record<string, unknown> } } };
		if (!('standard' in schema.properties.fence.properties)) {
			const issue = { path: '/fence/standard', message: expect.stringContaining('@schemd/core >= 1.7.0') };
			expect(validateSchemdJson(iecDoc)).toEqual([issue]);
			expect(jsonToSchemd(iecDoc)).toMatchObject({ ok: false, issues: [issue] });
			expect(compileSchemdJson(iecDoc)).toMatchObject({ ok: false, issues: [issue] });
			expect(() => schemdToJson(source, iecDoc.fence)).toThrow(/@schemd\/core >= 1\.7\.0/);
			return;
		}

		expect(validateSchemdJson(iecDoc)).toEqual([]);
		const compiled = compileSchemdJson(iecDoc);
		expect(compiled).toMatchObject({ ok: true, fence: { standard: 'iec' } });
		if (compiled.ok) expect(compiled.svg).toContain('width="52" height="20"');
		for (const declarations of [source, source.replaceAll('and:G', 'resistor:R')]) {
			const ir = schemdToJson(declarations, iecDoc.fence);
			expect(ir.components[0]?.options).toEqual({ standard: 'ieee' });
			expect(ir.components[1]?.options).toBeUndefined();
			const lowered = jsonToSchemd(ir);
			expect(lowered.ok).toBe(true);
			if (lowered.ok) {
				expect(parseSchematic(lowered.source, lowered.fence).components.map(c => 'standard' in c && c.standard))
					.toEqual(['ieee', 'iec']);
			}
		}
	});

	it('returns structured compiler diagnostics when JSON is valid IR but invalid topology/geometry', () => {
		const badPort = compileSchemdJson({
			components: [
				{ kind: 'resistor', id: 'R1', at: { x: 80, y: 80 } },
				{ kind: 'resistor', id: 'R2', at: { x: 260, y: 80 } }
			],
			connections: [{ from: 'R1.nope', to: 'R2.in' }]
		});
		expect(badPort.ok).toBe(false);
		if (!badPort.ok) {
			expect(badPort.issues).toEqual([]);
			expect(badPort.diagnostics[0]?.subcode).toBe('invalid-port');
			expect(badPort.diagnostics[0]?.data.validPorts).toEqual(['in', 'out']);
		}

		const badIr = compileSchemdJson(123);
		expect(badIr.ok).toBe(false);
		if (!badIr.ok) expect(badIr.issues[0]?.path).toBe('');
	});

	it('reports JSON-pointer issues for every invalid field shape', () => {
		expect(validateSchemdJson([])).toEqual([{ path: '', message: 'Document must be a JSON object.' }]);

		const issues = validateSchemdJson({
			extra: 1,
			fence: 'bad',
			subcircuits: 'bad',
			components: [],
			connections: 'bad'
		});
		expect(issues.map((i) => i.path)).toEqual(['/extra', '/fence', '/subcircuits', '/components', '/connections']);

		const fenceIssues = validateSchemdJson({
			fence: { title: '', bounds: 'nope', labels: 'nope', standard: 'ansi', x: 1 },
			components: [{ kind: 'ic', id: 'U1' }]
		});
		expect(fenceIssues.some((i) => i.path === '/fence/title')).toBe(true);
		expect(fenceIssues.some((i) => i.path === '/fence/bounds')).toBe(true);
		expect(fenceIssues.some((i) => i.path === '/fence/labels')).toBe(true);
		expect(fenceIssues.some((i) => i.path === '/fence/standard')).toBe(true);
		expect(fenceIssues.some((i) => i.path === '/components/0/options')).toBe(true);

		const boundsIssues = validateSchemdJson({
			fence: { bounds: { width: 1, height: 1.5, z: 0 } },
			components: [{ kind: 'resistor', id: 'R1', at: { x: 80, y: 80 } }]
		});
		expect(boundsIssues.map((i) => i.path)).toContain('/fence/bounds/width');
		expect(boundsIssues.map((i) => i.path)).toContain('/fence/bounds/height');
		expect(boundsIssues.map((i) => i.path)).toContain('/fence/bounds/z');

		const subIssues = validateSchemdJson({
			subcircuits: [
				'not-obj',
				{ name: '1bad', params: 'bad', components: [], connections: 'bad', expose: 'bad' },
				{ name: 'resistor', components: [{ kind: 'resistor', id: 'R1' }] },
				{ name: 'dup', params: { '1p': '"bad"' }, components: ['bad'], connections: ['bad'], expose: { '1e': 'bad' } },
				{ name: 'dup', components: [{ kind: 'resistor', id: 'R1' }] }
			],
			components: [
				{ kind: 'dup', id: 'D1', label: 'no', color: '#blue', options: { '1bad': 1 } },
				{ kind: 'unknown', id: '1bad', label: 'a"b', at: 'bad', placement: [], color: ' ', options: 'bad' },
				{ kind: 'resistor', id: 'R2', at: { x: Number.NaN, y: Number.POSITIVE_INFINITY }, placement: ['bad', { kind: 'bad', ref: '1bad', port: '1p', gap: -1, at: '1a' }, { kind: 'aligned-x', ref: 'R1', gap: 10, at: '1a' }] },
				{ kind: 'resistor', id: 'R3', options: { 'BAD_KEY': true, ok: 'has"quote' } },
				{ kind: 'resistor', id: 'R4', options: { type: 'bogus' } }
			],
			connections: [
				{
					from: 'bad',
					to: 'bad',
					color: '',
					curve: 'bad',
					dashed: 'no',
					signal: 'bad',
					relation: 'bad',
					markerStart: 'bad',
					markerEnd: 'bad',
					net: '1bad',
					width: 0,
					trunk: 'no',
					label: ''
				}
			]
		});
		expect(subIssues.length).toBeGreaterThan(25);
		expect(jsonToSchemd({ components: [] }).ok).toBe(false);
	});
});

describe('text that could change the lowered source', () => {
	const at = { x: 100, y: 100 };
	const resistor = { kind: 'resistor', id: 'R1', at };
	const withColor = (color: string) => ({ components: [{ ...resistor, color }] });
	const cell = (color: string) => ({
		subcircuits: [{
			name: 'cell',
			params: { tone: 'amber', red: '255' },
			components: [{ ...resistor, color }, { kind: 'resistor', id: 'R2', at: { x: 300, y: 100 } }],
			connections: [{ from: 'R1.out', to: 'R2.in', color }]
		}],
		components: [{ kind: 'cell', id: 'U1', at }]
	});

	it('does not let a carriage return in a color add a component', () => {
		const color = '#blue\rground:G9 at (400,400) #red';
		expect(compileSchemdJson(withColor(color))).toMatchObject({ ok: false, issues: [{ path: '/components/0/color' }] });
		expect(compileSchemdJson({ components: [resistor] }, { defaultColor: color }))
			.toMatchObject({ ok: false, issues: [{ path: '', message: expect.stringContaining('defaultColor') }] });
	});

	it('does not let a color carry options', () => {
		expect(compileSchemdJson(withColor('#blue [orientation=down]')))
			.toMatchObject({ ok: false, issues: [{ path: '/components/0/color' }] });
	});

	it('quotes bracket characters in option and connection label values', () => {
		const doc = {
			components: [resistor, { kind: 'resistor', id: 'R2', at: { x: 300, y: 100 } }],
			connections: [{ from: 'R1.out', to: 'R2.in', label: 'V[out]' }]
		};
		const compiled = compileSchemdJson(doc);
		expect(compiled.ok).toBe(true);
		if (compiled.ok) expect(compiled.source).toContain('[label="V[out]"]');
	});

	it.each([['\\n', '\n'], ['\\r', '\r'], ['\\r\\n', '\r\n'], ['U+2028', '\u2028'], ['U+2029', '\u2029']])('rejects %s in every text field', (_name, end) => {
		// The terminator goes last as well as inside: core trims colors before reading them.
		for (const text of [`a${end}b`, `a${end}`]) {
			const connection = { from: 'R1.in', to: 'R1.out', color: text, label: text };
			const issues = validateSchemdJson({
				fence: { title: text },
				subcircuits: [{ name: 'cell', params: { p: text }, components: [{ ...resistor, label: text, color: text }], connections: [connection] }],
				components: [
					{ ...resistor, label: text, color: text, options: { type: text } },
					{ kind: 'cell', id: 'U1', at, options: { p: text } }
				],
				connections: [connection]
			});
			expect(issues.map((issue) => issue.path)).toEqual([
				'/fence/title',
				'/subcircuits/0/params/p',
				'/subcircuits/0/components/0/label',
				'/subcircuits/0/components/0/color',
				'/subcircuits/0/connections/0/color',
				'/subcircuits/0/connections/0/label',
				'/components/0/label',
				'/components/0/color',
				'/components/0/options/type',
				'/components/1/options/p',
				'/connections/0/color',
				'/connections/0/label'
			]);
			expect(jsonToSchemd({ components: [resistor] }, { defaultColor: text, defaultTitle: text }))
				.toMatchObject({ ok: false, issues: [{ path: '' }, { path: '' }] });
		}
	});

	it.each(['#blue', 'blue', '#f80', '#ff8800cc', 'rgb(255, 136, 0)', 'hsl(30deg 100% 50% / 0.5)', '#brand-2'])('accepts the color %s', (color) => {
		expect(compileSchemdJson(withColor(color)).ok).toBe(true);
	});

	it.each(['', ' ', '#', '#blue #red', '#ff', '#ff88001', 'rgb(1 2)', 'rgb(300 0 0)', 'url(#x)', '#blue // note', '#{{tone}}'])('rejects the color "%s"', (color) => {
		expect(validateSchemdJson(withColor(color)).map((issue) => issue.path)).toEqual(['/components/0/color']);
	});

	it('keeps parameters usable in subcircuit colors without letting the text around them escape', () => {
		for (const color of ['#blue', '{{tone}}', '#{{tone}}', 'rgb({{red}} 0 0)']) {
			expect(compileSchemdJson(cell(color)).ok).toBe(true);
		}
		for (const color of ['#{{tone}} [orientation=down]', '#{{tone}} #red', 'rgb({{red}} 0 0) [dashed]', '#{{1}}']) {
			expect(validateSchemdJson(cell(color)).map((issue) => issue.path))
				.toEqual(['/subcircuits/0/components/0/color', '/subcircuits/0/connections/0/color']);
		}
	});
});

// Exercise both capability paths even when CI installs only one core version.
it.each([false, true])('checks the sheet standard against the core descriptor (supported = %s)', async (supported) => {
	vi.resetModules();
	vi.doMock('@schemd/core/grammar', async (original) => ({
		...await original<typeof import('@schemd/core/grammar')>(),
		SCHEMATIC_LANGUAGE_DESCRIPTOR: { fence: { attributes: supported ? { standard: {} } : {} } }
	}));
	try {
		const bridge = await import('../src/index.js');
		const source = 'and:G1 at (100, 100) #blue';
		const fence = { title: 'T', standard: 'ieee' } as const;
		const components = [{ kind: 'and', id: 'G1', at: { x: 100, y: 100 } }];
		expect(bridge.jsonToSchemd({ fence, components }).ok).toBe(supported);
		expect(bridge.validateSchemdJson({ fence: { standard: 'ansi' }, components })[0]?.path).toBe('/fence/standard');
		if (supported) {
			expect(bridge.schemdToJson(source, fence).fence).toMatchObject(fence);
		} else {
			expect(() => bridge.schemdToJson(source, fence)).toThrow(/@schemd\/core/);
		}
	} finally {
		vi.doUnmock('@schemd/core/grammar');
	}
});
