# Northstar airport pickup (development)

A local Angular + Express take-home app. The frontend runs on `http://localhost:3000`; Express runs on `http://localhost:8080`. Angular proxies `/api/*` to Express. The local dev API uses a deterministic stub and never calls the live challenge endpoint.

## Run

1. Install Node.js 20+ and dependencies with `npm install`.
2. Run `npm start`.
3. Open `http://localhost:3000` and use the development sign-in form.
4. Sample details: Alaska Airlines, AS0042, 2026-12-25, 14:30, 2 travelers, “Two carry-on bags”. Review, edit if needed, then send.

The dev UI currently uses a local demo identity so you can exercise form, draft, review, and submission behavior without project credentials. Before enabling Firebase Auth, create a Firebase project, enable Email/Password and Google providers, add a web app, and configure Auth/Firestore emulators if desired (Auth 9099, Firestore 8081). The API has a development stub identity; production requests must use verified Firebase ID tokens.

## Configuration

Copy `.env.example` to `.env` and fill in `FIREBASE_API_KEY` before building or starting the app. `.env` is ignored by Git. The Firebase web API key is public client configuration and is embedded in the browser bundle; it is not a backend secret. Keep `FLIGHT_API_TOKEN` in Secret Manager for deployed Functions and never commit it.

`STUB_FLIGHT_API=true` enables the local response stub. For live submissions, configure `CANDIDATE_NAME` and `FLIGHT_API_TOKEN` in backend runtime configuration. For deployed Firebase Functions, store `FLIGHT_API_TOKEN` with `firebase functions:secrets:set FLIGHT_API_TOKEN`; Functions deployment prompts for `CANDIDATE_NAME`. Never commit or paste the token into chat. Live deployment requires Firebase project access and an attached Cloud Billing account.

The flight API expects `airline`, `flightNumber`, `arrivalDate`, `arrivalTime`, `numOfGuests`, and optional `comments`. The server validates and trims fields, preserves flight number zeros, scopes idempotency to the user, and sends only one POST per key. It never retries an uncertain upstream submission.

## Tests

- `npm test` runs Angular and Express tests.
- `npm run test:server` runs server tests.

## Firebase deployment

Firebase Hosting serves Angular and rewrites `/api/**` to the `api` Cloud Function in `us-west1`. The function runs the existing Express API, verifies Firebase Auth ID tokens, and writes idempotency records to Firestore.

Cloud Functions for Firebase requires the project to use Blaze. A Google Cloud trial's $300 credit remains available after upgrading to a paid billing account until it expires or is spent. After the credit expires or is exhausted, usage beyond free quotas may be billed to the linked payment method. See [Firebase Functions billing](https://firebase.google.com/docs/functions/faq-and-troubleshooting) and [Google Cloud trial terms](https://cloud.google.com/signup-faqs).

Enable Email/Password and Google providers in Firebase Authentication. Store `FLIGHT_API_TOKEN` using `firebase functions:secrets:set FLIGHT_API_TOKEN`; the deploy will prompt for `CANDIDATE_NAME`. Never commit secrets or paste them into chat. Deploy with `firebase deploy --project=takehomemonster-33447` from an authenticated terminal.

## Reviewer walkthrough

1. Start with `npm start` and sign in locally.
2. Enter Alaska Airlines / AS0042 / 2026-12-25 / 14:30 / 2 travelers.
3. Review every field, edit once, and send once.
4. Confirm the success recap. Refresh before submission to see the saved draft.
