import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validate,payload} from './app';

test('validates a complete arrival request and preserves flight number zeros',()=>{
 const request={airline:' Alaska Airlines ',flightNumber:' AS0042 ',arrivalDate:'2026-12-25',arrivalTime:'14:30',numOfGuests:2,comments:'  Two carry-on bags  '};
 assert.deepEqual(validate(request),{});
 assert.deepEqual(payload(request),{airline:'Alaska Airlines',flightNumber:'AS0042',arrivalDate:'2026-12-25',arrivalTime:'14:30',numOfGuests:2,comments:'Two carry-on bags'});
});

test('rejects blank details and invalid dates, times, and guest counts',()=>{
 const errors=validate({airline:' ',flightNumber:'',arrivalDate:'2026-02-30',arrivalTime:'24:60',numOfGuests:1.5});
 assert.deepEqual(Object.keys(errors).sort(),['airline','arrivalDate','arrivalTime','flightNumber','numOfGuests']);
});

test('omits blank comments from the outbound payload',()=>{
 assert.deepEqual(payload({airline:'Delta',flightNumber:'0012',arrivalDate:'2026-06-01',arrivalTime:'09:05',numOfGuests:1,comments:'  '}),{airline:'Delta',flightNumber:'0012',arrivalDate:'2026-06-01',arrivalTime:'09:05',numOfGuests:1});
});

test('batch worker pool preserves input order with out-of-order completion and caps concurrency at three',async()=>{
 const {runPool}=await import('./app');let active=0,maxActive=0;
 const result=await runPool([80,10,40,5,15],3,async(delay,index)=>{active++;maxActive=Math.max(maxActive,active);await new Promise(r=>setTimeout(r,delay));active--;return index;});
 assert.equal(maxActive,3);assert.deepEqual(result,[0,1,2,3,4]);
});

test('shared idempotency key makes one upstream call across overlapping submissions',async()=>{
 const {submitFlight}=await import('./app');const original=globalThis.fetch;let calls=0;let release!:()=>void;
 const gate=new Promise<void>(r=>release=r);globalThis.fetch=async()=>{calls++;await gate;return new Response('{}',{status:200});};
 const flight={airline:'Delta',flightNumber:'0042',arrivalDate:'2026-06-01',arrivalTime:'09:05',numOfGuests:1};const key='a57c9bcb-1a18-4cf2-8b48-bb4d3a25a0f8';
 try{const first=submitFlight('batch-test',key,flight);await new Promise(r=>setTimeout(r,0));const second=await submitFlight('batch-test',key,flight);release();const result=await first;assert.equal(calls,1);assert.equal(result.body.state,'success');assert.equal(second.body.state,'pending');}finally{globalThis.fetch=original;}
});

test('failed upstream response is isolated as a failed item',async()=>{
 const {submitFlight}=await import('./app');const original=globalThis.fetch;globalThis.fetch=async()=>new Response('{}',{status:422});
 try{const result=await submitFlight('failed-test','b57c9bcb-1a18-4cf2-8b48-bb4d3a25a0f9',{airline:'Delta',flightNumber:'99',arrivalDate:'2026-06-01',arrivalTime:'09:05',numOfGuests:1});assert.equal(result.body.state,'failed');assert.equal(result.status,502);}finally{globalThis.fetch=original;}
});
