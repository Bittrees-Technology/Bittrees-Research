# Research work source — fixture pilot (Work Item v1)

This default-off pilot defines work for review. It does not deliver events to
Workflow/CRM, write CRM records, publish content, grant membership, issue
credentials or change contributor authority. No endpoint, scheduled job, live
store, environment toggle or publisher is registered. Vercel deployment of these
files does not activate the pilot. `RESEARCH_WORK_ENABLED` remains `false`.

## Work definitions

| Work type / workflow ID (revision 1) | Exact Roles resource | Review | Required criteria |
| --- | --- | --- | --- |
| `research.evidence-review` | `project:research:role:evidence-reviewer` | Human confirmation; internal draft | Source provenance; claim-to-source match; scope; uncertainty disclosure; no unsupported conclusion |
| `research.publication-review` | `project:research:role:researcher` | Human review and separate human publication decision; external-write risk | Exact publication copy; citations; rights; independent reviewer approval |

`research/evidence-reviewer` denotes the first project/role pair. Publication
review uses Researcher for the researcher/editor duty; it does not invent an
Editor credential or grant a role. Role labels are display data. Roles must
independently authorize the exact resource and pinned workflow before any future
live executor can claim work. These definitions are not evidence of such a grant.

`defineResearchWork` emits every Work Item v1 field: `version`, `workId`,
`revision`, `source`, `sourceRef`, `title`, `description`, `projectId`, `ownerId`,
`requiredRole`, `acceptanceCriteria`, `riskClass`, `reviewMode`, `priority`,
`dueAt`, `expiresAt`, `dependsOn`, `parentWorkId`, `status`, `createdAt`,
`updatedAt`. The source is `research`, status `assigned`, review mode `human`.
The fixture supplies a synthetic UUID; future CRM intake must assign the stable
work ID. It must not be reallocated on retry.

The exact contribution revision, project and ID are in `sourceRef`:
`{kind: "research-contribution", id, revision, projectId}`. A digest covers the
whole source snapshot (including publication copy, citation revisions/passages
and rights). Text is untrusted data and cannot change the fixed definition.
The work revision and source revision are separate concurrency bindings.

## Assignment envelope

```json
{
  "event": {
    "version": 1,
    "eventId": "uuid",
    "eventType": "work.assigned",
    "workId": "uuid",
    "workRevision": 1,
    "occurredAt": "ISO-8601",
    "issuer": "https://research.bittrees.org",
    "audience": "https://workflow.bittrees.org",
    "issuedAt": 1796990400000,
    "expiresAt": 1797076800000,
    "payloadDigest": "sha256 canonical payload",
    "payload": {
      "workItem": "complete Work Item v1 object",
      "workType": "research.evidence-review",
      "sourceDigest": "sha256 canonical source snapshot"
    }
  },
  "signature": "base64 Ed25519 signature",
  "keyId": "sha256 DER SPKI public key"
}
```

Signatures use `Bittrees Work Item Event v1\n` plus the existing
`shared/signed-action.mjs` canonical JSON helper (sorted keys, no whitespace).
The verifier pins the public key out of band. It never trusts a key supplied by
an envelope. Issuer/audience, exact envelope/event/payload fields, freshness
(15 minutes), 24-hour event lifetime, payload digest and the complete fixed work
item are verified. No unsigned fallback exists. An exact duplicate returns its
original acknowledgement; a changed envelope with the same event ID conflicts.
There is at most one fixture run per work ID / workflow revision.

## Fixture receipts and human decisions

`test-support/research-work-pilot.mjs` is an explicit-opt-in, in-memory receiver.
It is not a durable outbox, CRM completion authority or real approval service.
Its receipt is:

```json
{
  "version": 1,
  "fixtureOnly": true,
  "eventId": "uuid",
  "workId": "uuid",
  "workRevision": 1,
  "sourceRef": {"kind": "research-contribution", "id": "uuid", "revision": 3, "projectId": "uuid"},
  "sourceDigest": "sha256",
  "workflowId": "research.evidence-review",
  "workflowRevision": 1,
  "runId": "uuid",
  "revision": 1,
  "status": "pending",
  "resultDigest": null,
  "evidenceDigest": null,
  "validationDigest": null,
  "humanDecisionRef": null,
  "failureCode": null,
  "updatedAt": "ISO-8601"
}
```

States are `pending → in_review → accepted|rejected`; `pending|in_review` can
become `failed`. Only publication-review work with accepted review and a separate,
fresh, pinned signed human decision can record the synthetic `published` status.
That method records no external publication. Rejected/failed work cannot publish
or automatically restart. A reviewed successor needs a new work item.

The `work-validation` envelope follows Work Item v1, signed under
`Bittrees Work Validation v1\n`, with its own pinned fixture human key. It binds
work/revision, workflow/revision, run, result/evidence digests, every criterion,
validator ID/revision, independent human principal and nonempty `approvalRef`.
Decisions expire after at most five minutes. Publication requires a distinct
human approval reference and rechecks the exact source copy and revision.
Receipt mutations require the current receipt revision. Unknown fields, bad
keys, rejected/incomplete criteria and stale source/review decisions fail closed.

All keys in `tests/fixtures/research-work-keys.json` are **public test fixtures**.
The fixture human signer simulates authenticated approval; it does not authenticate
or authorize a real person. Real authenticated human decisions, durable outbox,
CRM/Workflow intake, completion-plus-validation status ownership, Roles checks
and operational keys remain separate future integration gates. This pilot never
marks a CRM task `done`.

## Validation

Run `node --test scripts/research-work-source.test.mjs` (Node built-ins only).
The standard registry `yarn test` glob includes it without new dependencies.
Coverage includes one contribution → one work item → one review → one validation
→ one receipt, both work definitions, source/revision and exact-copy binding,
rejection, stale receipts/events/decisions, duplicate/conflicting events, pinned
keys, independent human approval and no publication without a human decision.
