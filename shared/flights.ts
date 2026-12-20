function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validate(flight: any): Record<string, string> {
  const errors: Record<string, string> = {};

  if (typeof flight?.airline !== 'string' || !flight.airline.trim()) {
    errors.airline = 'Airline is required.';
  }
  if (typeof flight?.flightNumber !== 'string' || !flight.flightNumber.trim()) {
    errors.flightNumber = 'Flight number is required.';
  }
  if (!isRealDate(flight?.arrivalDate)) {
    errors.arrivalDate = 'Use a real date in YYYY-MM-DD format.';
  }
  if (
    typeof flight?.arrivalTime !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(flight.arrivalTime)
  ) {
    errors.arrivalTime = 'Use local time in HH:mm format.';
  }
  if (
    typeof flight?.numOfGuests !== 'number' ||
    !Number.isInteger(flight.numOfGuests) ||
    flight.numOfGuests < 1
  ) {
    errors.numOfGuests = 'Enter a positive whole number.';
  }
  if (flight?.comments !== undefined && typeof flight.comments !== 'string') {
    errors.comments = 'Comments must be text.';
  }

  return errors;
}

export function payload(flight: any): Record<string, unknown> {
  const result: Record<string, unknown> = {
    airline: flight.airline.trim(),
    flightNumber: flight.flightNumber.trim(),
    arrivalDate: flight.arrivalDate,
    arrivalTime: flight.arrivalTime,
    numOfGuests: flight.numOfGuests,
  };

  if (typeof flight.comments === 'string' && flight.comments.trim()) {
    result.comments = flight.comments.trim();
  }

  return result;
}

// Batch processing keeps results in input order even when requests finish out of order.
export async function runPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;

      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(workers);
  return results;
}

export interface SubmissionResult {
  status: number;
  body: { state: string; error?: string; message?: string; fields?: Record<string, string> };
}

function batchState({ status, body }: SubmissionResult): string {
  if (body.state === 'success') return 'confirmed';
  if (body.state !== 'failed') return body.state;
  if (status === 502) return 'rejected';
  if (status === 400 || status === 409) return 'invalid';
  return 'not_attempted';
}

// Run at most three submissions at once and report each item's outcome independently.
export function submitBatch(
  items: unknown[],
  submit: (key: string, flight: unknown) => Promise<SubmissionResult>,
) {
  return runPool(items, 3, async (item, index) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      !('idempotencyKey' in item) ||
      !('flight' in item)
    ) {
      return {
        index,
        state: 'invalid',
        error: 'Each item must include flight and idempotencyKey.',
      };
    }
    try {
      const key = typeof item.idempotencyKey === 'string' ? item.idempotencyKey : '';
      const result = await submit(key, item.flight);
      const { error, message, fields } = result.body;
      return { index, state: batchState(result), error, message, fields };
    } catch {
      return { index, state: 'not_attempted', error: 'Unexpected submission failure.' };
    }
  });
}
