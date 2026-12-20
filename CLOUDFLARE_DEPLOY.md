# Deployment walkthrough

## Architecture

- Angular frontend is built locally and hosted on Firebase Hosting.
- Firebase Authentication handles Google and email sign-in and issues ID tokens.
- Cloudflare Worker verifies those tokens, exposes the REST API, and calls the flight API.
- Cloud Firestore stores flight submissions, processing state, and idempotency records.
- The Worker accesses Firestore through Google Workload Identity Federation. No service-account key file is used.

## 1. Confirm Firebase

Authentication is already configured for project `takehomemonster-33447`. In Firebase Console, confirm the default Firestore database exists in Native mode. The Worker writes to the `(default)` database.

The Worker uses Google IAM to call Firestore, so the Firestore rules can continue denying direct browser reads and writes. Google IAM controls the Worker’s access.

## 2. Create the Worker identity

1. The starter Worker already deployed in this account is named `monstertakehome`.
2. Its Worker ID is assigned and stable unless the Worker is deleted and recreated. Record the **Cloudflare account ID** and this **Worker ID** for Google federation.

## 3. Connect Google Cloud to the Worker

Open a terminal where `gcloud` is signed into the Google account that can administer project `takehomemonster-33447`.

Enable the federation APIs:

```sh
gcloud services enable iam.googleapis.com sts.googleapis.com firestore.googleapis.com \
  --project=takehomemonster-33447
```

Create a Workload Identity Pool:

```sh
gcloud iam workload-identity-pools create workers \
  --project=takehomemonster-33447 \
  --location=global \
  --display-name="Cloudflare Workers"
```

Create its Cloudflare OIDC provider. Replace the two placeholders with the IDs from step 2:

```sh
gcloud iam workload-identity-pools providers create-oidc cloudflare \
  --project=takehomemonster-33447 \
  --location=global \
  --workload-identity-pool=workers \
  --display-name="Cloudflare Worker" \
  --issuer-uri="https://oidc.cloudflare.com/accounts/<CLOUDFLARE_ACCOUNT_ID>/federated" \
  --attribute-mapping="google.subject=assertion.sub" \
  --attribute-condition="assertion.sub == 'worker:<WORKER_ID>' && assertion.execution == 'deployed'"
```

Grant only this Worker access to Firestore documents:

```sh
gcloud projects add-iam-policy-binding takehomemonster-33447 \
  --member="principal://iam.googleapis.com/projects/542135749134/locations/global/workloadIdentityPools/workers/subject/worker:<WORKER_ID>" \
  --role="roles/datastore.user"
```

Allow a few minutes for the IAM grant to propagate. [Cloudflare’s Google federation guide](https://developers.cloudflare.com/workers/configuration/federated-credentials/google-cloud/) describes the same trust setup.

## 4. Push the Worker code and connect GitHub Builds

The code changes must be committed and pushed before Cloudflare can build them. Do not add your local `.env` file to Git.

After the updated code is on `main` in `willsyn7/monsterTakeHome`:

1. In Cloudflare, open **Workers & Pages → Workers → monstertakehome → Settings → Builds → Connect**.
2. Authorize the Cloudflare GitHub app and select `willsyn7/monsterTakeHome`, branch `main`.
3. Set root directory to `/`, leave build command empty, and set deploy command to `npx wrangler deploy`.
4. Save the connection. Cloudflare will deploy the Worker from the linked repository on pushes to `main`.

The Worker's `wrangler.toml` already names the Worker and declares the Google federation binding. Its provider resource path is set to project number `542135749134` and pool/provider `workers/cloudflare`.

## 5. Add the flight API credentials

In the Worker settings, open **Variables and Secrets** and add `FLIGHT_API_TOKEN` and `CANDIDATE_NAME` as runtime secrets. Keep `STUB_FLIGHT_API` set to `false`. Do not put the secret values in Git, `wrangler.toml`, or frontend build variables.

`ALLOWED_ORIGIN` is configured for the default Firebase Hosting domains:

- `https://takehomemonster-33447.web.app`
- `https://takehomemonster-33447.firebaseapp.com`

If you use a custom site domain, add its origin to `ALLOWED_ORIGIN` and add its domain in Firebase Authentication → Settings → Authorized domains.

## 6. Build and deploy Firebase Hosting

Create a local `.env` in the project root. It is ignored by Git. Set:

```dotenv
FIREBASE_API_KEY=<Firebase web app API key>
API_BASE_URL=https://monstertakehome.synwill7777.workers.dev
```

Use the actual Worker URL shown in Cloudflare. Then build and deploy Hosting:

```sh
npm run build -- --configuration production
npx firebase deploy --only hosting
```

## 7. Verify the flow

1. Open `https://<worker-url>/api/health`; expect `{"ok":true,"stub":false}`.
2. Open the Firebase Hosting site and sign in.
3. Submit a test flight. Confirm the page reports success and a `flightSubmissions` document appears in the default Firestore database.

Cloudflare Worker logs are available in the Worker’s **Observability / Logs** view. Flight request and processing state data are stored in Firestore.

## Reviewer invitations

From WSL, sign in to `gcloud` with an account that can create documents in
`takehomemonster-33447`. Generate a fresh invitation just before sending the
review email:

```sh
node scripts/create-flight-invite.mjs
```

The command prints a Firebase Hosting link under `/review/#invite=…` and the UTC expiration time. The
invite expires seven days after it is issued, including after redemption.
Treat the link as a credential until the reviewer claims it. Firestore stores
the SHA-256 hash of the code and records the first Firebase user ID to redeem it.

### How redemption works

Angular reads the invite code from the URL fragment and removes it from the
address bar. Once signed in, the app posts the code to
`POST /api/invites/redeem` with the Firebase ID token. The Worker checks
expiration and claims the invite for the first signed-in account to redeem it.
The same account can reopen the original link before expiration.

Angular sends the resulting invite ID in `X-Flight-Invite` with the Firebase ID
token on submission. The Worker enforces the bound account and expiry on both
flight routes. An absent, invalid, expired, or mismatched invite returns 403.

Deploy Hosting and the Worker together when rolling out the invitation flow.
Generate the reviewer's invite shortly before sending the email.
