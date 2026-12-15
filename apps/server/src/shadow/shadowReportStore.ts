import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TurnBrief, TurnEnvelope } from '@murder-loop-ai/ai-contracts';
import type { ShadowRunReport, ShadowSemanticRecord } from '@murder-loop-ai/game-core';

export type ShadowStoredPayload =
  | { kind: 'completed'; report: ShadowRunReport }
  | {
      kind: 'compiler_unavailable';
      envelope: TurnEnvelope;
      semantic: ShadowSemanticRecord;
    }
  | {
      kind: 'non_action';
      envelope: TurnEnvelope;
      semantic: ShadowSemanticRecord;
      turnBrief: TurnBrief;
    };

export interface ShadowReportRecord {
  turnId: string;
  envelope: TurnEnvelope;
  status: 'pending' | 'completed' | 'failed';
  createdAt: string;
  completedAt?: string;
  payload?: ShadowStoredPayload;
  error?: string;
}

export type ShadowReportSummary = Omit<ShadowReportRecord, 'payload'>;

export class ShadowReportStore {
  readonly #capacity: number;
  readonly #records = new Map<string, ShadowReportRecord>();

  constructor(capacity = 50, readonly filePath?: string) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error('Shadow report capacity must be a positive integer.');
    }
    this.#capacity = capacity;
    this.#load();
  }

  begin(envelope: TurnEnvelope): ShadowReportRecord {
    if (this.#records.has(envelope.turnId)) {
      throw new Error(`Shadow report ${envelope.turnId} already exists.`);
    }
    const record: ShadowReportRecord = {
      turnId: envelope.turnId,
      envelope: structuredClone(envelope),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    this.#records.set(record.turnId, record);
    this.#evictOverflow();
    this.#persist(record);
    return cloneRecord(record);
  }

  complete(turnId: string, payload: ShadowStoredPayload): ShadowReportRecord {
    const current = this.#require(turnId);
    const record: ShadowReportRecord = {
      ...current,
      status: 'completed',
      completedAt: new Date().toISOString(),
      payload: structuredClone(payload),
      error: undefined,
    };
    this.#records.set(turnId, record);
    this.#persist(record);
    return cloneRecord(record);
  }

  fail(turnId: string, error: unknown): ShadowReportRecord {
    const current = this.#require(turnId);
    const record: ShadowReportRecord = {
      ...current,
      status: 'failed',
      completedAt: new Date().toISOString(),
      payload: undefined,
      error: error instanceof Error ? error.message : String(error),
    };
    this.#records.set(turnId, record);
    this.#persist(record);
    return cloneRecord(record);
  }

  get(turnId: string): ShadowReportRecord | undefined {
    const record = this.#records.get(turnId);
    return record ? cloneRecord(record) : undefined;
  }

  list(): ShadowReportSummary[] {
    return [...this.#records.values()]
      .reverse()
      .map((record) => {
        const { payload: _payload, ...summary } = cloneRecord(record);
        return summary;
      });
  }

  #load(): void {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      const lines = readFileSync(this.filePath, 'utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        const record = JSON.parse(line) as ShadowReportRecord;
        this.#records.set(record.turnId, record);
      }
      this.#evictOverflow();
    } catch (error) {
      console.warn(`Shadow report log could not be loaded; starting with an empty store: ${
        error instanceof Error ? error.message : String(error)
      }`);
      this.#records.clear();
    }
  }

  #persist(record: ShadowReportRecord): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, 'utf8');
      if (statSync(this.filePath).size > 2_000_000) {
        const records = [...this.#records.values()]
          .map((entry) => JSON.stringify(entry))
          .join('\n');
        writeFileSync(this.filePath, `${records}${records ? '\n' : ''}`, 'utf8');
      }
    } catch (error) {
      console.warn(`Shadow report log could not be persisted: ${
        error instanceof Error ? error.message : String(error)
      }`);
    }
  }

  #require(turnId: string): ShadowReportRecord {
    const record = this.#records.get(turnId);
    if (!record) throw new Error(`Shadow report ${turnId} does not exist.`);
    return record;
  }

  #evictOverflow(): void {
    while (this.#records.size > this.#capacity) {
      const oldest = this.#records.keys().next().value as string | undefined;
      if (!oldest) return;
      this.#records.delete(oldest);
    }
  }
}

export const shadowReportStore = new ShadowReportStore(
  50,
  process.env.SHADOW_REPORT_STORE_PATH
    ?? fileURLToPath(new URL('../data/shadow-runs.jsonl', import.meta.url)),
);

function cloneRecord(record: ShadowReportRecord): ShadowReportRecord {
  return structuredClone(record) as ShadowReportRecord;
}
