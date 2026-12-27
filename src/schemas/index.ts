import { z } from 'zod';

/**
 * Zod 4 rewords its built-in messages (e.g. "Invalid input: expected string,
 * received number"). The CLI prints these messages to users, so the schemas
 * below keep the Zod 3 wording by supplying explicit error maps.
 */
function receivedType(input: unknown): string {
  if (input === null) {
    return 'null';
  }
  if (Array.isArray(input)) {
    return 'array';
  }
  return typeof input;
}

/**
 * Schema for validating project names
 * Allows alphanumeric characters, hyphens, and underscores
 */
export const projectNameSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined
        ? 'Required'
        : `Expected string, received ${receivedType(issue.input)}`,
  })
  .min(1, 'Project name is required')
  .max(214, 'Project name is too long')
  .regex(
    /^[a-zA-Z0-9-_]+$/,
    'Project name can only contain letters, numbers, hyphens, and underscores'
  );

/**
 * Schema for validating package manager selection
 */
export const packageManagerSchema = z.enum(['npm', 'pnpm', 'yarn'], {
  error: (issue) =>
    issue.input === undefined
      ? 'Required'
      : typeof issue.input === 'string'
        ? `Invalid enum value. Expected 'npm' | 'pnpm' | 'yarn', received '${issue.input}'`
        : `Expected 'npm' | 'pnpm' | 'yarn', received ${receivedType(issue.input)}`,
});

/**
 * Schema for validating the create command options
 */
export const createOptionsSchema = z.object({
  name: projectNameSchema,
  packageManager: packageManagerSchema.default('npm'),
  skipInstall: z.boolean().default(false),
  addTailwind: z.boolean().default(false),
  addZustand: z.boolean().default(false),
  addReactRouter: z.boolean().default(false),
  addEslintPrettier: z.boolean().default(false),
});

/**
 * Inferred type from the create options schema
 */
export type CreateOptions = z.infer<typeof createOptionsSchema>;

/**
 * Validates a project name and returns the result
 */
export function validateProjectName(name: string): { valid: boolean; error?: string } {
  const result = projectNameSchema.safeParse(name);
  if (!result.success) {
    return { valid: false, error: result.error.issues[0]?.message };
  }
  return { valid: true };
}