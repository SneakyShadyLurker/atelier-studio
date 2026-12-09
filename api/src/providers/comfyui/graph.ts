import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { submissionNodeClass } from './privacy';

export type WorkflowGraph = Record<string, unknown>;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses workflow JSON into a plain object, returning null for invalid/non-object JSON (e.g., test stubs). */
export function tryParseWorkflowGraph(workflowText: string): WorkflowGraph | null {
  try {
    const parsed: unknown = JSON.parse(workflowText);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function nodeClassType(node: unknown): string | null {
  if (!isPlainObject(node)) return null;
  const cls = node.class_type;
  return typeof cls === 'string' && cls.length > 0 ? cls : null;
}

export function nodeInputs(node: unknown): Record<string, unknown> | null {
  if (!isPlainObject(node)) return null;
  return isPlainObject(node.inputs) ? node.inputs : null;
}

/** Returns `class_type` of `saveImageNodeId` in a workflow graph, or null when unparseable/absent. */
export function extractTerminalNodeClass(workflowText: string, saveImageNodeId: string): string | null {
  const graph = tryParseWorkflowGraph(workflowText);
  return graph ? nodeClassType(graph[saveImageNodeId]) : null;
}

/** Collects every `class_type` present in a workflow graph (empty set for unparseable stubs). */
export function extractNodeClasses(workflowText: string): ReadonlySet<string> {
  const classes = new Set<string>();
  const graph = tryParseWorkflowGraph(workflowText);
  if (!graph) return classes;
  for (const node of Object.values(graph)) {
    const cls = nodeClassType(node);
    if (cls !== null) classes.add(cls);
  }
  return classes;
}

/** Canonical path to the private ComfyUI worker's submitted-node allowlist. */
export const WORKER_ALLOWED_NODES_PATH = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  'infra',
  'comfyui',
  'atelier_private',
  'allowed_nodes.json',
);

export function loadWorkerAllowedNodes(path = WORKER_ALLOWED_NODES_PATH): ReadonlySet<string> {
  return new Set(JSON.parse(readFileSync(path, 'utf8')) as string[]);
}

/** Returns submission node classes in `graph` missing from `allowed` (in encounter order). */
export function missingWorkerNodeClasses(
  graph: WorkflowGraph,
  outputKind: 'image' | 'video' | undefined,
  allowed: ReadonlySet<string>,
): string[] {
  const memoryImages = outputKind !== 'video';
  const missing: string[] = [];
  for (const node of Object.values(graph)) {
    const rawClass = nodeClassType(node);
    if (rawClass === null) continue;
    const submitted = submissionNodeClass(rawClass, memoryImages);
    if (!allowed.has(submitted)) missing.push(submitted);
  }
  return missing;
}
