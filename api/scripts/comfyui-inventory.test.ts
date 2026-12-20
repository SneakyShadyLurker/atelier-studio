import { expect, test } from 'bun:test';
import { comfyuiInventory } from './comfyui-inventory';

test('inventory covers configured graph modes, private worker classes and source hashes', () => {
  const inventory = comfyuiInventory();
  expect(inventory.models).toHaveLength(9);
  const graphs = inventory.models.flatMap((model) => model.graphs);
  // Six base graphs, five reference graphs and one extend graph.
  expect(graphs).toHaveLength(12);
  for (const id of ['moss-image-edit', 'moss-depth', 'moss-color']) {
    const model = inventory.models.find((m) => m.id === id);
    expect(model?.graphs.map((graph) => graph.kind)).toEqual(['reference']);
    expect(model?.graphs[0]?.privateClasses).toContain('AtelierLoadImage');
  }
  const ck = inventory.models.find((model) => model.id === 'ideogram-4-6-ck');
  expect(ck?.graphs.map((graph) => graph.kind)).toEqual(['base']);
  expect(ck?.graphs[0]?.requiredClasses).toContain('ModelAttentionBackend');
  const h3Reference = inventory.models.find((model) => model.id === 'minimax-h3-image')?.graphs.find((graph) => graph.kind === 'reference');
  expect(h3Reference?.privateClasses).toContain('AtelierLoadImage');
  for (const graph of graphs) {
    expect(graph.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(graph.missingWorkerClasses).toEqual([]);
    expect(graph.loaders.length).toBeGreaterThan(0);
    expect(graph.samplerRecipe.length).toBeGreaterThan(0);
  }
  const extend = graphs.find((graph) => graph.kind === 'extend');
  expect(extend?.requiredClasses).toContain('MiniMaxH3AddGuide');
  expect(extend?.privateClasses).toContain('AtelierLoadVideo');
  expect(extend?.privateClasses).toContain('AtelierSaveVideo');
});
