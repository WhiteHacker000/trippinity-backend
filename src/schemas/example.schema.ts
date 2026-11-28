import { z } from 'zod';

/**
 * Example request-validation schema.
 *
 * This is an isolated fixture used to demonstrate/verify the reusable
 * Zod validation middleware. It is NOT a business endpoint and does not
 * represent any Phase 1 feature.
 */
export const exampleQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(10),
});

export type ExampleQuery = z.infer<typeof exampleQuerySchema>;