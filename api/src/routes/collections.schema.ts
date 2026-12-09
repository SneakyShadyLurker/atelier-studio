import { z } from 'zod';
import { NameOnlyBody, uuidParam } from './_schema';

export const MAX_COLLECTIONS_PER_USER = 50;

export const CreateBody = NameOnlyBody;

export const PatchBody = NameOnlyBody;

export const CollectionParamSchema = uuidParam('id');

export const ReorderBody = z.object({
  orderedIds: z.array(z.uuid()).min(1).max(MAX_COLLECTIONS_PER_USER),
}).strict();
