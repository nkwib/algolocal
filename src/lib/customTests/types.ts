import type { ConsoleLogEntry } from '../consoleCapture';

export type CustomCase = { id: string; input: string; source: 'seed' | 'user' | 'ai'; why?: string };

export type Expected =
  | { kind: 'value'; value: unknown }
  | { kind: 'unavailable'; reason: 'no-reference' | 'reference-untrusted' | 'reference-error' };

export type CustomCaseResult = {
  id: string;
  input: string;
  actual: unknown;
  error: string | null;
  expected: Expected;
  passed: boolean | null;
  logs: ConsoleLogEntry[];
  executionTime: number;
  /** 超时被看门狗掐掉 */
  timedOut?: boolean;
};

export type ReferenceStatus = 'trusted' | 'untrusted' | 'missing';
