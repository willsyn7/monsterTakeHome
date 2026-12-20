import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payload, validate, runPool } from '../shared/flights';
import { submitFlight } from './app';

test('validates complete arrival details and keeps leading flight number zeros', () => {
  const flight = {
    airline: ' Alaska Airlines ',
    flightNumber: ' AS0042 ',
    arrivalDate: '2026-12-25',
    arrivalTime: '14:30',
    numOfGuests: 2,
    comments: '  Two carry-on bags  ',
  };

  assert.deepEqual(validate(flight), {});
  assert.deepEqual(payload(flight), {
    airline: 'Alaska Airlines',
    flightNumber: 'AS0042',
    arrivalDate: '2026-12-25',
    arrivalTime: '14:30',
    numOfGuests: 2,
    comments: 'Two carry-on bags',
  });
});

test('rejects blank details, invalid dates and times, and fractional guest counts', () => {
  const errors = validate({
    airline: ' ',
    flightNumber: '',
    arrivalDate: '2026-02-30',
    arrivalTime: '24:60',
    numOfGuests: 1.5,
  });

  assert.deepEqual(Object.keys(errors).sort(), [
    'airline',
    'arrivalDate',
    'arrivalTime',
    'flightNumber',
    'numOfGuests',
  ]);
});

test('omits blank comments from the outbound payload', () => {
  assert.deepEqual(
    payload({
      airline: 'Delta',
      flightNumber: '0012',
      arrivalDate: '2026-06-01',
      arrivalTime: '09:05',
      numOfGuests: 1,
      comments: '  ',
    }),
    {
      airline: 'Delta',
      flightNumber: '0012',
      arrivalDate: '2026-06-01',
      arrivalTime: '09:05',
      numOfGuests: 1,
    },
  );
});

test('limits batch concurrency and preserves input order', async () => {
  let active = 0;
  let maximumActive = 0;

  const results = await runPool([80, 10, 40, 5, 15], 3, async (delay, index) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, delay));
    active -= 1;
    return index;
  });

  assert.equal(maximumActive, 3);
  assert.deepEqual(results, [0, 1, 2, 3, 4]);
});

test('uses one upstream call for overlapping submissions with the same key', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env['FLIGHT_API_TOKEN'];
  const originalCandidate = process.env['CANDIDATE_NAME'];
  process.env['FLIGHT_API_TOKEN'] = 'test-token';
  process.env['CANDIDATE_NAME'] = 'Test Candidate';
  let calls = 0;
  let releaseRequest!: () => void;
  const requestGate = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  const flight = {
    airline: 'Delta',
    flightNumber: '0042',
    arrivalDate: '2026-06-01',
    arrivalTime: '09:05',
    numOfGuests: 1,
  };
  const key = 'a57c9bcb-1a18-4cf2-8b48-bb4d3a25a0f8';

  globalThis.fetch = async () => {
    calls += 1;
    await requestGate;
    return new Response('{}', { status: 200 });
  };

  try {
    const firstRequest = submitFlight('batch-test', key, flight);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const secondResult = await submitFlight('batch-test', key, flight);
    releaseRequest();
    const firstResult = await firstRequest;

    assert.equal(calls, 1);
    assert.equal(firstResult.body.state, 'success');
    assert.equal(secondResult.body.state, 'pending');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env['FLIGHT_API_TOKEN'];
    else process.env['FLIGHT_API_TOKEN'] = originalToken;
    if (originalCandidate === undefined) delete process.env['CANDIDATE_NAME'];
    else process.env['CANDIDATE_NAME'] = originalCandidate;
  }
});

test('reports an upstream rejection as a failed request', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env['FLIGHT_API_TOKEN'];
  const originalCandidate = process.env['CANDIDATE_NAME'];
  process.env['FLIGHT_API_TOKEN'] = 'test-token';
  process.env['CANDIDATE_NAME'] = 'Test Candidate';
  globalThis.fetch = async () => new Response('{}', { status: 422 });

  try {
    const result = await submitFlight(
      'failed-test',
      'b57c9bcb-1a18-4cf2-8b48-bb4d3a25a0f9',
      {
        airline: 'Delta',
        flightNumber: '99',
        arrivalDate: '2026-06-01',
        arrivalTime: '09:05',
        numOfGuests: 1,
      },
    );

    assert.equal(result.body.state, 'failed');
    assert.equal(result.status, 502);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env['FLIGHT_API_TOKEN'];
    else process.env['FLIGHT_API_TOKEN'] = originalToken;
    if (originalCandidate === undefined) delete process.env['CANDIDATE_NAME'];
    else process.env['CANDIDATE_NAME'] = originalCandidate;
  }
});
