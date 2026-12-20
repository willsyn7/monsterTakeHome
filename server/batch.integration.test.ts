import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

test('returns independent batch results in input order', async () => {
  process.env['STUB_FLIGHT_API'] = 'true';

  const { app } = await import('./app');
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const apiUrl = `http://127.0.0.1:${address.port}`;

  try {
    const response = await fetch(`${apiUrl}/api/flights/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            idempotencyKey: 'a57c9bcb-1a18-4cf2-8b48-bb4d3a25a0f8',
            flight: {
              airline: 'Delta',
              flightNumber: '0042',
              arrivalDate: '2026-06-01',
              arrivalTime: '09:05',
              numOfGuests: 1,
            },
          },
          {
            idempotencyKey: 'b57c9bcb-1a18-4cf2-8b48-bb4d3a25a0f9',
            flight: {
              airline: '',
              flightNumber: '',
              arrivalDate: 'invalid',
              arrivalTime: '25:00',
              numOfGuests: 0,
            },
          },
          {
            idempotencyKey: 'c57c9bcb-1a18-4cf2-8b48-bb4d3a25a110',
            flight: {
              airline: 'Alaska',
              flightNumber: '0007',
              arrivalDate: '2026-12-25',
              arrivalTime: '14:30',
              numOfGuests: 2,
            },
          },
        ],
      }),
    });

    assert.equal(response.status, 200);
    const result = (await response.json()) as {
      results: Array<{ index: number; state: string }>;
    };
    assert.deepEqual(
      result.results.map(({ index, state }) => [index, state]),
      [
        [0, 'confirmed'],
        [1, 'invalid'],
        [2, 'confirmed'],
      ],
    );
  } finally {
    server.close();
  }
});
