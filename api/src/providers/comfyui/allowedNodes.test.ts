import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BUILTIN_MODELS_DIR, loadLocalModelCatalog, modelGraphPaths } from './catalog';
import { loadWorkerAllowedNodes, missingWorkerNodeClasses, type WorkflowGraph } from './graph';

// Every bundled graph, including the disabled templates.
const { models: LOCAL_MODELS } = loadLocalModelCatalog({ builtinDir: BUILTIN_MODELS_DIR, includeDisabled: true });

// The private worker rejects any /prompt node outside
// infra/comfyui/atelier_private/allowed_nodes.json. /object_info is not
// filtered; readiness also checks the advertised submission allowlist.
const allowed = loadWorkerAllowedNodes();

test.each([...LOCAL_MODELS])('$id graphs use only worker-allowlisted node classes', (model) => {
  for (const { path } of modelGraphPaths(model)) {
    const graph = JSON.parse(readFileSync(path, 'utf8')) as WorkflowGraph;
    expect(missingWorkerNodeClasses(graph, model.outputKind, allowed), path).toEqual([]);
  }
});
