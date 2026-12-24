function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function captionText(prompt: string): string | null {
  if (!prompt.trimStart().startsWith('{')) return null;
  try {
    const obj: unknown = JSON.parse(prompt);
    if (!record(obj)) return null;
    const { high_level_description: text, compositional_deconstruction: scene } = obj;
    if (typeof text !== 'string' || !text.trim() || !record(scene)
        || typeof scene.background !== 'string' || !Array.isArray(scene.elements)) return null;
    return text;
  } catch {
    return null;
  }
}
