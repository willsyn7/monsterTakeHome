# Airport pickup

Travelers sign in, enter their arrival flight details, review them, and send them to the pickup team. The app keeps an unfinished draft in the browser tab and shows confirmation after the API reports success.

[Hosted app](https://takehomemonster-33447.web.app) · [Deployment guide](CLOUDFLARE_DEPLOY.md)

## Reviewer guide

| Area | Where to look | What to look for |
| --- | --- | --- |
| Batch processing | [Shared flight logic](shared/flights.ts#L56) | Processes up to three items at a time, preserves input order, and reports results independently. Each request accepts up to ten items. |
| Google OAuth | [Angular sign-in](src/app/app.component.ts), [Worker token verification](worker/index.ts#L158) | Firebase handles Google sign-in. The Worker verifies the Firebase ID token before accepting an API request. |
| Cloudflare Worker | [Request handler](worker/index.ts), [Worker config](wrangler.toml) | Handles both submission routes, writes to Firestore using Google Workload Identity Federation, and calls the flight API with server credentials. |
| Safe retries | [Submission handling](worker/index.ts#L203) | A Firestore record associates the idempotency key and payload with a signed-in user. A repeated key reuses the recorded outcome, and changed details are rejected for that key. |
| Accessibility | [Form and labels](src/app/app.component.html), [Focus management](src/app/app.component.ts), [Progress announcements](src/app/progress-status.component.ts), [Reduced motion](src/styles.css#L580) | A skip link, visible keyboard focus, associated field errors, focus after form transitions, live progress announcements, and reduced motion support help users complete the form. |

The frontend is an Angular app on Firebase Hosting. Firebase Authentication supports Google sign-in and existing email/password accounts. The production Worker stores submission details and state in Firestore. The local Express API uses stub responses for development.

## Try it locally

Use Node.js 22 and npm. Create a local `.env` with a Firebase web app API key. Use a Firebase project with the sign-in provider you want to test. The checked-in Angular Firebase configuration points to the project's Firebase app, so use the matching web key or update [the Firebase configuration](src/app/firebase.ts) for a different project. Authorize `localhost` in that project's Firebase Authentication settings if needed.

```dotenv
FIREBASE_API_KEY=<your Firebase web app API key>
```

```sh
npm ci
npm start
```

Open [localhost:3000](http://localhost:3000). Angular proxies `/api` to the local stub on port 8080. Sign-in still uses Firebase. The stub lets you try the flight form without contacting the real flight API.

```sh
npm test       # Validation, retry handling, and batch processing tests
npm run build  # Build the Angular app
```

For a production build, set `API_BASE_URL` to the deployed Worker origin. The flight API credentials belong in Cloudflare Worker secrets. See the [deployment guide](CLOUDFLARE_DEPLOY.md).

## API routes

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Reports whether the API is running and whether stub mode is active. |
| `POST /api/flight` | Submits one flight. Send an `Idempotency-Key` UUID with the flight fields. |
| `POST /api/flights/batch` | Accepts an `items` array of objects with `idempotencyKey` and `flight` fields. Returns one result per item in input order. |

The live submission routes require a Firebase ID token in the `Authorization` header. The hosted app uses the live flight endpoint. Use the local stub for sample submissions. To review accessibility, try tabbing from the skip link through the form, submitting with a required field empty, and advancing through review and confirmation.

### Reviewer invitations

The review email contains a link that expires seven days after it is generated.
Open the link, sign in with Google, and submit the flight form. Firebase handles
sign-in and the Worker ties the invitation to the account that first redeems it.
You can reopen the link with that account until it expires.

The Worker requires a valid invitation on live flight submissions. The local
stub supports trying the form without an invitation. See the
[invitation setup](CLOUDFLARE_DEPLOY.md#reviewer-invitations) for issuing a link.
