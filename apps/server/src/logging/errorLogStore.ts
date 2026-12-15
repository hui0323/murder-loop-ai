import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ErrorLogLevel = 'error' | 'warn';

export interface ErrorLogInput {
  event: string;
  stage: string;
  message: string;
  requestId?: string;
  gameSessionId?: string;
  turnId?: string;
  input?: string;
  reason?: string;
  details?: Record<string, unknown>;
  error?: unknown;
}

export interface ErrorLogRecord extends ErrorLogInput {
  timestamp: string;
  level: ErrorLogLevel;
}

interface ErrorLogStoreOptions {
  filePath?: string | null;
  now?: () => Date;
  maxBytes?: number;
}

const DEFAULT_FILE_PATH = fileURLToPath(
  new URL('../../logs/server-errors.ndjson', import.meta.url),
);
const SECRET_KEY = /api[-_]?key|authorization|cookie|password|secret|token/i;

export class ErrorLogStore {
  readonly #filePath: string | null;
  readonly #now: () => Date;
  readonly #maxBytes: number;
  readonly #memory: ErrorLogRecord[] = [];

  constructor(options: ErrorLogStoreOptions = {}) {
    this.#filePath = options.filePath === undefined ? DEFAULT_FILE_PATH : options.filePath;
    this.#now = options.now ?? (() => new Date());
    this.#maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  }

  error(input: ErrorLogInput): ErrorLogRecord {
    return this.#record('error', input);
  }

  warn(input: ErrorLogInput): ErrorLogRecord {
    return this.#record('warn', input);
  }

  list(limit = 50, level?: ErrorLogLevel): ErrorLogRecord[] {
    const boundedLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const records = this.#filePath ? this.#readPersistentRecords() : [...this.#memory];
    return records
      .filter((record) => !level || record.level === level)
      .reverse()
      .slice(0, boundedLimit);
  }

  #record(level: ErrorLogLevel, input: ErrorLogInput): ErrorLogRecord {
    const record: ErrorLogRecord = {
      timestamp: this.#now().toISOString(),
      level,
      ...input,
      ...(input.error === undefined ? {} : { error: normalizeError(input.error) }),
    };
    this.#memory.push(record);
    if (this.#memory.length > 200) this.#memory.shift();
    if (this.#filePath) this.#append(record);
    return record;
  }

  #append(record: ErrorLogRecord): void {
    if (!this.#filePath) return;
    try {
      mkdirSync(dirname(this.#filePath), { recursive: true });
      const line = `${JSON.stringify(sanitize(record))}\n`;
      if (
        existsSync(this.#filePath)
        && statSync(this.#filePath).size + Buffer.byteLength(line) > this.#maxBytes
      ) {
        rmSync(`${this.#filePath}.1`, { force: true });
        renameSync(this.#filePath, `${this.#filePath}.1`);
      }
      appendFileSync(this.#filePath, line, 'utf8');
    } catch (error) {
      console.error('[error-log-write-failed]', error);
    }
  }

  #readPersistentRecords(): ErrorLogRecord[] {
    if (!this.#filePath || !existsSync(this.#filePath)) return [];
    try {
      return readFileSync(this.#filePath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [JSON.parse(line) as ErrorLogRecord];
          } catch {
            return [];
          }
        });
    } catch (error) {
      console.error('[error-log-read-failed]', error);
      return [];
    }
  }
}

export const errorLogStore = new ErrorLogStore();

function normalizeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const withCause = error as Error & { cause?: unknown; statusCode?: number; code?: string };
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
      ...(withCause.code ? { code: withCause.code } : {}),
      ...(withCause.statusCode ? { statusCode: withCause.statusCode } : {}),
      ...(withCause.cause === undefined ? {} : { cause: normalizeError(withCause.cause) }),
    };
  }
  return { name: 'NonError', message: String(error) };
}

function sanitize(value: unknown): unknown {
  const seen = new WeakSet<object>();
  return JSON.parse(JSON.stringify(value, (key, current: unknown) => {
    if (SECRET_KEY.test(key)) return '[REDACTED]';
    if (typeof current === 'bigint') return String(current);
    if (typeof current === 'string') return current.slice(0, 8_000);
    if (typeof current === 'object' && current !== null) {
      if (seen.has(current)) return '[Circular]';
      seen.add(current);
    }
    return current;
  })) as unknown;
}
