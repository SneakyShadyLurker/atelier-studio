import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BUILTIN_MODELS_DIR, loadBuiltinCatalog, loadLocalModelCatalog } from './catalog';
import { buildWorkflow } from './template';

interface Node { class_type: string; inputs: Record<string, unknown> }

const ids = ['moss-image-edit', 'moss-depth', 'moss-color'];
const catalog = loadLocalModelCatalog({ builtinDir: BUILTIN_MODELS_DIR, enableModels: ids });
const ordinary = loadBuiltinCatalog();
const sources = ['first', 'second', 'third', 'fourth'];

for (const id of ids) {
  test(`${id} is opt-in and accepts exactly its declared reference counts`, () => {
    expect(ordinary.byId.has(id)).toBe(false);
    const model = catalog.byId.get(id);
    if (!model?.referenceWorkflowPath) throw new Error('missing reference graph');
    expect(model.requiresReferenceImages).toBe(true);
    expect(model.promptIsEncoderText).toBe(false);
    const max = id === 'moss-image-edit' ? 4 : id === 'moss-color' ? 2 : 1;
    expect(model.maxReferenceImages).toBe(max);
    const text = readFileSync(model.referenceWorkflowPath, 'utf8');
    for (const size of Object.values(model.ratioDims)) {
      const render = (referenceImages: string[]) => buildWorkflow(text, {
        ...size, count: 1, prompt: 'A green scarf', seed: 777, steps: model.defaultSteps, referenceImages,
      }, model.referenceRequiredPlaceholders) as Record<string, Node>;
      expect(() => render([])).toThrow('referenceImage is required');
      expect(() => render([...sources, 'extra'])).toThrow('more reference images');
      for (let count = 1; count <= max; count++) {
        const supplied = sources.slice(0, count);
        const graph = render(supplied);
        const nodes = Object.values(graph);
        expect(nodes.filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image)).toEqual(supplied);
        for (const node of nodes) {
          for (const value of Object.values(node.inputs)) {
            if (Array.isArray(value)) expect(graph[String(value[0])]).toBeDefined();
          }
        }
        expect(JSON.stringify(graph)).not.toContain('{{');
        if (id === 'moss-image-edit') {
          const encoders = nodes.filter((n) => n.class_type === 'TextEncodeMOSSImageEdit');
          expect(encoders).toHaveLength(2);
          for (const encoder of encoders) {
            expect(encoder.inputs.edit_format).toBe('Moss-Image-Edit');
            expect(Object.keys(encoder.inputs).filter((k) => k.startsWith('images.'))).toEqual(
              supplied.map((_, i) => `images.image_${i}`),
            );
          }
        } else {
          const control = nodes.find((n) => n.class_type === 'MOSSImageControl');
          expect(control?.inputs.color_map !== undefined).toBe(id === 'moss-color');
          expect(control?.inputs.depth_map !== undefined).toBe(id === 'moss-depth' || count === 2);
          for (const resize of nodes.filter((n) => n.class_type === 'ImageScale')) {
            expect(resize.inputs).toMatchObject({ ...size, crop: 'disabled' });
          }
        }
      }
    }
  });
}
