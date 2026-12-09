import { promptLibraryOpts } from '../api/prompts';
import { useGatedQuery } from './useGatedQuery';

export function usePromptLibrary() {
  return useGatedQuery(promptLibraryOpts());
}
