import {onRequest} from 'firebase-functions/v2/https';
import {defineSecret, defineString} from 'firebase-functions/params';
import {app} from '../../server/app';

const flightApiToken = defineSecret('FLIGHT_API_TOKEN');
const candidateName = defineString('CANDIDATE_NAME');

export const api = onRequest(
  {region: 'us-west1', secrets: [flightApiToken]},
  (request, response) => {
    process.env['FLIGHT_API_TOKEN'] = flightApiToken.value();
    process.env['CANDIDATE_NAME'] = candidateName.value();
    return app(request, response);
  },
);
