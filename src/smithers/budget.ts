export interface CloudCharge {
  requestId: string;
  actualCloudDebitMicroUsd: number;
}

export interface CloudBudgetSnapshot {
  maximumMicroUsd: number;
  caseBoundMicroUsd: number;
  spentMicroUsd: number;
  overshootMicroUsd: number;
  requestCount: number;
}

function nonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer`);
  }
}

export class CloudBudget {
  readonly maximumMicroUsd: number;
  readonly caseBoundMicroUsd: number;
  readonly #seen = new Map<string, number>();

  constructor(options: {
    maximumMicroUsd: number;
    caseBoundMicroUsd: number;
  }) {
    nonNegativeInteger(options.maximumMicroUsd, 'maximum cloud budget');
    if (
      !Number.isSafeInteger(options.caseBoundMicroUsd) ||
      options.caseBoundMicroUsd < 1
    ) {
      throw new Error('case cloud bound must be a positive safe integer');
    }
    this.maximumMicroUsd = options.maximumMicroUsd;
    this.caseBoundMicroUsd = options.caseBoundMicroUsd;
  }

  observe(rows: CloudCharge[]): void {
    for (const row of rows) {
      if (!row.requestId.trim()) {
        throw new Error('cloud charge request id must be non-empty');
      }
      nonNegativeInteger(
        row.actualCloudDebitMicroUsd,
        'cloud charge',
      );
      const previous = this.#seen.get(row.requestId);
      if (
        previous !== undefined &&
        previous !== row.actualCloudDebitMicroUsd
      ) {
        throw new Error(`cloud charge changed for request ${row.requestId}`);
      }
      this.#seen.set(row.requestId, row.actualCloudDebitMicroUsd);
    }
  }

  get spentMicroUsd(): number {
    return [...this.#seen.values()].reduce((sum, value) => sum + value, 0);
  }

  assertMayStartCase(caseId: string): void {
    if (this.spentMicroUsd + this.caseBoundMicroUsd > this.maximumMicroUsd) {
      throw new Error(`cloud budget admission denied for ${caseId}`);
    }
  }

  snapshot(): CloudBudgetSnapshot {
    const spentMicroUsd = this.spentMicroUsd;
    return {
      maximumMicroUsd: this.maximumMicroUsd,
      caseBoundMicroUsd: this.caseBoundMicroUsd,
      spentMicroUsd,
      overshootMicroUsd: Math.max(0, spentMicroUsd - this.maximumMicroUsd),
      requestCount: this.#seen.size,
    };
  }
}
