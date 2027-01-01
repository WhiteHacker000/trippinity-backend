import { z } from 'zod';
import type { ZodError, ZodIssue } from 'zod';

function parsedType(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'number' && Number.isNaN(value)) return 'nan';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  return typeof value;
}

/**
 * Preserve Zod 3 wording for issue kinds used by the current schemas.
 * Unhandled Zod 4 issue kinds keep their Zod 4 message intentionally.
 */
export function formatZodIssue(issue: ZodIssue, input?: unknown): string {
  if (issue.code === 'invalid_type') {
    if (issue.expected === 'int') return 'Expected integer, received float';
    if (issue.expected === 'number' && Number.isNaN(Number(input))) {
      return 'Expected number, received nan';
    }
    if (issue.expected === 'string' && input === undefined) return 'Required';
    return `Expected ${issue.expected}, received ${parsedType(input)}`;
  }

  if (issue.code === 'too_small') {
    if (issue.origin === 'string') {
      return `String must contain at least ${issue.minimum} character(s)`;
    }
    if (issue.origin === 'number') {
      return issue.inclusive
        ? `Number must be greater than or equal to ${issue.minimum}`
        : `Number must be greater than ${issue.minimum}`;
    }
  }

  if (issue.code === 'too_big') {
    if (issue.origin === 'string') {
      return `String must contain at most ${issue.maximum} character(s)`;
    }
    if (issue.origin === 'number') {
      return issue.inclusive
        ? `Number must be less than or equal to ${issue.maximum}`
        : `Number must be less than ${issue.maximum}`;
    }
  }

  if (issue.code === 'invalid_format' && issue.format === 'url') {
    return 'Invalid url';
  }

  if (issue.code === 'invalid_value') {
    // Do not reflect attacker-controlled values (which may be credentials) in
    // validation messages. The field path and generic failure remain useful.
    return 'Invalid enum value';
  }

  return issue.message;
}

export function flattenZodError(error: ZodError, input?: unknown) {
  const hasInput = arguments.length > 1;
  return error.flatten((issue) => {
    if (!hasInput) return issue.message;
    let issueInput = input;
    for (const segment of issue.path) {
      if (issueInput === null || issueInput === undefined) break;
      issueInput = (issueInput as Record<PropertyKey, unknown>)[segment];
    }
    return formatZodIssue(issue, issueInput);
  });
}

z.config({ customError: (issue) => formatZodIssue(issue as ZodIssue, issue.input) });
