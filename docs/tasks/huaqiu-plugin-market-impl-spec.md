# Huaqiu Plugin Market — Implementation Specification

## 1. Objective

Create a new repository, `huaqiu-plugin-market`, implementing the Huaqiu plugin marketplace as a standalone Next.js application deployed through Docker.

The service is responsible for:

- Public plugin discovery and detail pages.
- Plugin submission and contributor identity.
- Huaqiu review and approval.
- Plugin identity and version metadata.
- Immutable ZIP artifact references.
- Catalog APIs consumed by DSH plugins.
- Publication and withdrawal of approved versions.
- Administrative management and audit history.

The service must not manage local DSH plugin installation, activation, or runtime state.

## 2. Architecture and technology constraints

Implement a modular monolith.

- Next.js with TypeScript.
- PostgreSQL for persistent metadata and workflow state.
- Prisma for database access and migrations.
- Dockerfile for production image builds.
- Docker Compose for local development and deployment.
- Zod for request validation and shared domain schemas.
- OpenAPI 3.x for the public API contract.

Do not introduce microservices, Kubernetes, a message broker, or a separate artifact-storage service for the POC.

Use the existing Huaqiu Datastream upload service as the artifact-storage provider.

Keep infrastructure adapters behind module interfaces so that the storage provider can be replaced later without changing catalog or submission logic.

## 3. Repository layout

```text
huaqiu-plugin-market/
├── src/
│   ├── app/
│   │   ├── (marketplace)/
│   │   │   ├── plugins/
│   │   │   └── page.tsx
│   │   ├── admin/
│   │   │   ├── submissions/
│   │   │   ├── plugins/
│   │   │   └── users/
│   │   └── api/
│   │       └── v1/
│   ├── modules/
│   │   ├── identity/
│   │   ├── catalog/
│   │   ├── submissions/
│   │   ├── review/
│   │   └── distribution/
│   ├── infrastructure/
│   │   ├── database/
│   │   ├── datastream/
│   │   └── logging/
│   ├── contracts/
│   └── lib/
├── prisma/
├── tests/
├── docs/
│   ├── api/
│   │   └── openapi.yaml
│   └── architecture.md
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── README.md
```

Do not create a separate package for every module. Keep module boundaries logical and enforce them through imports and service interfaces.

## 4. Domain model

Use the following logical entities. Exact Prisma field types and relations are implementation details.

### Plugin

Represents a stable marketplace identity.

- `id`: server-generated internal ID.
- `name`: stable package identity, unique across the marketplace.
- `displayName`.
- `description`.
- `category`.
- `iconUrl`.
- `authorId`.
- `repositoryUrl`: optional attribution/source reference, not an installation source.
- `visibility`: public or private.
- `status`: active or withdrawn.
- `createdAt`, `updatedAt`.

For the POC, use the plugin package name as the externally visible identity. Do not introduce a second independently managed `pluginId` in the client contract.

Enforce package-name ownership on the server. A contributor must not be able to publish a new version under another publisher's package name without authorization.

### PluginVersion

Represents one immutable release.

- `id`.
- `pluginId`.
- `version`: SemVer.
- `description`: optional version-specific release notes.
- `artifactUrl`: uploaded ZIP URL.
- `sha512`: artifact digest.
- `artifactSize`: bytes.
- `manifest`: validated package manifest snapshot.
- `compatibility`: DSH and Plugin Manager requirements.
- `status`: pending, approved, rejected, or withdrawn.
- `createdAt`, `publishedAt`.

Enforce unique `(pluginId, version)`.

A published version is immutable. Replacing its ZIP, manifest, or checksum requires a new version.

### Submission

Represents a contributor's request to publish a version.

- `id`.
- `pluginId`: nullable until identity is established.
- `versionId`.
- `submitterId`.
- `artifactUrl`.
- `artifactSha512`.
- `submissionMetadata`.
- `status`: submitted, under_review, approved, rejected, withdrawn.
- `createdAt`, `updatedAt`.

### Review

Records an administrative decision.

- `id`.
- `submissionId`.
- `reviewerId`.
- `decision`.
- `comment`.
- `createdAt`.

Keep review history append-only. Do not overwrite previous review decisions.

### User

Use the existing Huaqiu identity integration where available. Do not implement an independent password system for the POC.

Persist only the identity fields needed for marketplace ownership, authorization, and audit.

## 5. Submission workflow

The DSH plugin client creates a distributable ZIP and uploads it directly to the Huaqiu Datastream endpoint:

`POST https://www.eda.cn/openapi/datastream/upload`

The upload endpoint is an artifact-storage service, not the marketplace submission API.

Expected sequence:

1. DSH Host uploads the ZIP using the existing Huaqiu upload utility.
2. Datastream returns an artifact URL.
3. DSH Host submits the URL, package identity, version, manifest and digest to the marketplace API.
4. Marketplace validates the submission metadata and records the submission.
5. Marketplace retrieves and inspects the artifact before approval.
6. An administrator reviews the submission.
7. Approval publishes the immutable version and makes it discoverable.
8. Rejection records the reason and leaves the version unpublished.

Do not trust the client-provided URL, manifest, digest, or filename as proof of artifact contents.

The backend must:

- Validate the artifact URL against the configured Datastream host/allow-list.
- Fetch the ZIP server-side for inspection.
- Enforce download size and timeout limits.
- Calculate SHA-512 from the actual artifact bytes.
- Compare it with the submitted digest.
- Validate ZIP structure and package manifest.
- Reject unsafe archive entries, path traversal, absolute paths, symlink escapes and duplicate paths.
- Ensure the artifact contains the expected distributable package structure.
- Persist the verified digest and metadata.

Do not execute submitted plugin code during review.

## 6. API contract

All APIs are under `/api/v1`.

### Public catalog

`GET /api/v1/plugins`

Support:

- Pagination.
- Keyword search.
- Category filtering.
- Sorting.
- Optional compatibility filters.

Only approved, active plugins and versions may appear.

`GET /api/v1/plugins/:name`

Returns plugin metadata and approved latest version.

`GET /api/v1/plugins/:name/versions`

Returns approved versions.

`GET /api/v1/plugins/:name/versions/:version`

Returns the complete installation metadata for one approved version.

Example response:

```json
{
  "name": "@huaqiu/pcb-assistant",
  "displayName": "PCB Assistant",
  "version": "1.0.0",
  "artifact": {
    "url": "https://artifact.example/plugin.zip",
    "sha512": "hex-digest",
    "size": 123456
  },
  "compatibility": {
    "minManagerVersion": "1.0.0",
    "dsh": "^0.2.0"
  }
}
```

The example is illustrative. Define the actual response using Zod and OpenAPI.

Artifact URLs must identify immutable version artifacts. Never return an unversioned "latest.zip" as the installation target.

### Submission

`POST /api/v1/submissions`

Authenticated.

Accepts:

- Package name.
- Version.
- Display metadata.
- Manifest.
- Artifact URL returned by Datastream.
- Client-reported SHA-512.
- Optional source/attribution information.
- Release notes.

Returns a submission ID and status.

`GET /api/v1/submissions/:id`

Authenticated. The submitter may access their own submissions; administrators may access all submissions.

`POST /api/v1/submissions/:id/resubmit`

Only when the submission workflow explicitly permits resubmission. A changed artifact must create a new version or submission record; never mutate a published version.

### Administration

`GET /api/v1/admin/submissions`

`GET /api/v1/admin/submissions/:id`

`POST /api/v1/admin/submissions/:id/approve`

`POST /api/v1/admin/submissions/:id/reject`

`POST /api/v1/admin/plugins/:name/withdraw`

All administrative APIs require server-enforced administrator authorization.

Approval and rejection must create audit records.

## 7. Authentication and authorization

Use the existing Huaqiu authentication mechanism if an integration is available.

Separate these roles:

- Anonymous: browse public catalog.
- Authenticated contributor: submit and inspect own submissions.
- Reviewer: inspect and decide submissions.
- Administrator: manage plugin ownership, publication, and withdrawal.

Never trust role names or user IDs supplied by the browser. Resolve identity and permissions server-side.

**POC exception (accepted):** the proof-of-concept build also accepts a password at
`/login` — one configured account, `admin` / `huaqiu` by default
(`POC_ADMIN_USERNAME`, `POC_ADMIN_PASSWORD`, `POC_PASSWORD_LOGIN=0` to remove it) —
so a demo can open the review queue without a Huaqiu session. It is a fallback:
it answers only when a request carries no Huaqiu credential, a rejected token is
never rescued by its cookie, and the account's role comes from the ordinary
`ADMIN_USER_IDS` bootstrap grant. One shared account, no lockout, no per-user
audit trail — it must be switched off before the service faces anything but the
POC.

The DSH plugin must not receive administrator credentials.

## 8. Marketplace UI

Implement two distinct experiences.

### Public marketplace

- Plugin listing.
- Search and category filtering.
- Plugin detail page.
- Version and compatibility information.
- Publisher and attribution information.
- Installation instructions for supported DSH clients.

The public website is a discovery surface. DSH installation should use the structured API, not scrape website HTML.

### Admin portal

- Submission queue.
- Submission detail and artifact metadata.
- Review decision and comments.
- Plugin/version history.
- Publisher ownership and attribution.
- Withdraw/publish controls.
- Audit history.

Keep the review workflow straightforward. Do not implement elaborate reputation, rating, social, or payment systems in the POC.

## 9. Security and operational requirements

- Do not execute uploaded plugin code.
- Do not expose private submissions through public APIs.
- Validate all input with Zod.
- Apply upload-reference, artifact-download, and archive-extraction limits.
- Protect administrative routes and mutation APIs.
- Avoid open redirects and arbitrary URL fetching.
- Restrict backend artifact retrieval to approved storage hosts to prevent SSRF.
- Apply rate limits to submission and authentication endpoints.
- Record review, publication, and withdrawal events.
- Use structured logs without logging tokens or sensitive user data.
- Use database transactions for publication state changes.

## 10. Docker and deployment

Provide:

- Production Dockerfile with a multi-stage build.
- Non-root runtime user.
- Production Next.js standalone output where supported.
- Health endpoint.
- Docker Compose for local Next.js + PostgreSQL development.
- Environment-variable-based configuration.
- Prisma migration command and documented deployment sequence.

Do not bake credentials, Datastream tokens, database passwords, or Huaqiu API secrets into the image.

The application must support a reverse proxy and externally configured public base URL.

## 11. Testing

Minimum tests:

- Package identity ownership.
- Duplicate version rejection.
- Submission authorization.
- Artifact URL allow-list.
- Actual ZIP digest verification.
- Unsafe ZIP rejection.
- Invalid manifest rejection.
- Approval and rejection authorization.
- Published version immutability.
- Public catalog visibility.
- Withdrawn version exclusion.
- API pagination and filtering.

Use stubbed Datastream responses in ordinary tests. Live Datastream tests must be opt-in and must not run during the normal test suite.

## 12. Non-goals

- No npm registry or Git installation source.
- No DSH plugin index compatibility.
- No local plugin installation or activation.
- No DSH runtime management.
- No execution sandbox or server-side plugin hosting.
- No payment, subscription, or monetization system.
- No generalized third-party extension platform beyond the Huaqiu DSH plugin use case.

## 13. Acceptance criteria

1. The application builds and runs in Docker.
2. A contributor can submit a ZIP artifact reference.
3. The backend independently verifies the artifact.
4. An administrator can approve or reject the submission.
5. Only approved versions appear in public catalog APIs.
6. A published version returns immutable artifact URL and SHA-512.
7. The DSH client can retrieve installation metadata without accessing the database.
8. No local DSH runtime state is stored or managed by the marketplace.
9. API contracts and deployment instructions are documented.