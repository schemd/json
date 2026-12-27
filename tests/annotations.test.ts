import { expect, it, vi } from 'vitest';
import { compileSchemdJson, getSchemdJsonSchema, schemdToJson, validateSchemdJson } from '../src/index.js';

const components = [{ kind: 'resistor', id: 'R', at: { x: 140, y: 100 } }];
const voltage = { quantity: 'voltage', from: 'R.out', to: 'R.in', label: 'V_R', style: 'signs', side: 'bottom', color: '#blue' } as const;
const current = { quantity: 'current', from: 'R.in', to: 'R.out', pos: 'mid' } as const;

it('uses the installed compiler for schema discovery and a complete annotation round trip', () => {
	const data = { components, annotations: [voltage, current] };
	const schema = getSchemdJsonSchema() as { properties: Record<string, unknown> };
	if (!schema.properties.annotations) {
		expect(validateSchemdJson(data)).toMatchObject([{ path: '/annotations', message: expect.stringContaining('@schemd/core') }]);
		return;
	}
	expect(validateSchemdJson(data)).toEqual([]);
	const result = compileSchemdJson(data);
	expect(result.ok).toBe(true);
	if (!result.ok) return;
	const json = schemdToJson(result.source);
	expect(json.annotations).toEqual([voltage, { ...current, color: '#slate', side: 'auto' }]);
	const again = compileSchemdJson(json);
	expect(again.ok).toBe(true);
	if (again.ok) expect(schemdToJson(again.source)).toEqual(json);
	const sub = compileSchemdJson({
		subcircuits: [{ name: 'arm', components, annotations: [voltage] }],
		components: [{ kind: 'arm', id: 'A', at: { x: 100, y: 100 } }]
	});
	expect(sub.ok).toBe(true);
	if (sub.ok) expect(schemdToJson(sub.source).annotations?.[0]).toMatchObject({ from: 'A_R.out', to: 'A_R.in' });
});

// The locked peer predates directed references. Exercise the same public
// capability boundary on the floor and on compilers which already support it.
it.each([false, true])('handles annotation capability = %s', async (enabled) => {
	vi.resetModules();
	const annotation = {
		sides: ['auto', 'bottom'], styles: ['signs', 'arrow'], positions: ['mid', 'after'],
		prepositions: { voltage: 'across', current: 'along' }
	};
	vi.doMock('@schemd/core/grammar', async original => ({
		...await original<typeof import('@schemd/core/grammar')>(),
		SCHEMATIC_LANGUAGE_DESCRIPTOR: { fence: { attributes: {} }, ...(enabled && { annotation }) }
	}));
	vi.doMock('@schemd/core', async original => {
		const real = await original<typeof import('@schemd/core')>();
		const endpoints = { from: { componentId: 'R', port: 'in' }, to: { componentId: 'R', port: 'out' }, color: { kind: 'token', value: 'slate' } };
		return { ...real, parseSchematic: () => ({
			...real.parseSchematic('resistor:R at (140,100) #amber', { title: 'T' }),
			annotations: [{ ...current, ...endpoints, label: '', side: 'auto' }, { ...voltage, ...endpoints }]
		}) };
	});
	try {
		const bridge = await import('../src/index.js');
		const data = { components, annotations: [voltage, current] };
		if (!enabled) {
			expect(bridge.jsonToSchemd(data)).toMatchObject({ ok: false, issues: [{ path: '/annotations' }] });
			return;
		}
		const parsed = bridge.schemdToJson('fixture');
		expect(parsed.annotations).toEqual([
			{ ...current, side: 'auto', color: '#slate' },
			{ ...voltage, from: 'R.in', to: 'R.out', color: '#slate' }
		]);
		const result = bridge.jsonToSchemd({ ...data, subcircuits: [{ name: 'cell', components, annotations: [current, { ...current, pos: undefined }] }] });
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.source).toContain('  current along R.in -> R.out #slate [pos=mid]');
			expect(result.source).toContain('voltage "V_R" across R.out -> R.in #blue [side=bottom style=signs]');
		}
		const paths = (annotations: unknown) => bridge.validateSchemdJson({ components, annotations }).map(i => i.path);
		expect(paths(42)).toEqual(['/annotations']);
		expect(paths([null, { ...current, quantity: 'power', style: 'signs', side: 'other', extra: 2 }, { ...voltage, pos: 'mid' }]))
			.toEqual(['/annotations/0', '/annotations/1/extra', '/annotations/1/quantity', '/annotations/1/side', '/annotations/1/style', '/annotations/1/pos', '/annotations/2/pos']);
		expect(paths([{ ...voltage, style: 'unsupported', label: 'x"\n', from: '?', color: '#blue [side=top]' }, { ...current, pos: 'middle', to: 'oops' }]))
			.toEqual(['/annotations/0/from', '/annotations/0/color', '/annotations/0/label', '/annotations/0/style', '/annotations/1/to', '/annotations/1/pos']);
	} finally {
		vi.doUnmock('@schemd/core');
		vi.doUnmock('@schemd/core/grammar');
		vi.resetModules();
	}
});
