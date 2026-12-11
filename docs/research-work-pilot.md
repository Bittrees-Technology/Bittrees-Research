# Research source intake — fixture pilot (Work Item v1.1)

Research proposes review work to the canonical **CRM registry**. It does not
assign work directly to Workflow. The pilot remains default-off:
`RESEARCH_WORK_ENABLED = false`. There is no live endpoint, fetch, delivery
worker, CRM/database write, production key configuration, publication,
membership/credential change or authority activation.

## Work definitions

| Logical work type | Exact Roles resource | Pinned workflow ID / revision | Review and criteria |
| --- | --- | --- | --- |
| `research.evidence-review` | `project:research:role:evidence-reviewer` | `research-evidence-review-v1` / 1 | Human confirmation; source provenance, claim/source match, scope, uncertainty and no unsupported conclusion |
| `research.publication-review` | `project:research:role:researcher` | `research-publication-review-v1` / 1 | Human publication decision; exact copy, citations, rights and independent reviewer approval |

Researcher carries the editorial duty; this defines no new credential or grant.
The workflow IDs use CRM's permitted identifier syntax. Roles must separately
approve any future execution scope. Task text and references never grant it.

`defineResearchWork` accepts a source-proposed `workId` and preserves it through
signing, the request and fixture acknowledgement. If omitted at initial proposal
creation, Research generates it once. CRM must preserve that ID; its task ID and
canonical outbox event ID are separate. A changed workflow definition needs a new
proposal or explicitly reviewed successor, not a replay of an old prototype.

The v1.1 reference is exactly:

```json
{"kind":"research-contribution","id":"contribution UUID","publicationId":"publication UUID"}
```

The contribution ID remains the source's ID. Publication ID is explicit source
metadata, including for an unpublished draft; it does not assert publication.
The old prototype's `revision`/`projectId` reference fields are superseded by this
strict CRM union. Project and owner remain work-item fields and must match CRM's
reviewed server mapping. Research cannot select a CRM workspace.

The source's revision and complete snapshot digest (including proposed copy,
citation revisions/passages and rights) are appended to the signed description
as **untrusted provenance text**. This retains source-side revision/content
binding without adding fields rejected by CRM's strict payload/reference schema.
It is not completion evidence or an authority assertion. Title is limited to 200
characters and description including provenance to 4,000; overflow rejects
rather than silently truncating the source or its digest.

## Signed source event and request

`researchIntakeRequest` returns a descriptor only:

```json
{
  "url": "https://crm.bittrees.org/api/integrations/work-items/intake",
  "method": "POST",
  "headers": {"content-type":"application/json"},
  "body": {
    "event": {
      "version": 1,
      "eventId": "source event UUID",
      "eventType": "work.created",
      "workId": "source-proposed UUID",
      "workRevision": 1,
      "occurredAt": "ISO-8601",
      "issuer": "https://research.bittrees.org",
      "audience": "https://crm.bittrees.org",
      "issuedAt": 1796990400000,
      "expiresAt": 1797076800000,
      "payloadDigest": "sha256 canonical payload",
      "payload": {
        "workItem": "complete Work Item v1 object",
        "autoStart": false
      }
    },
    "signature": "base64 Ed25519 signature",
    "keyId": "sha256 DER SPKI public key"
  }
}
```

The work item explicitly includes `revision:1`, `status:"assigned"`,
`evidence:[]` and `reviewState:"pending"`. CRM also owns and enforces those
initial defaults. The old payload's `workType` and `sourceDigest` extensions are
not sent; logical type is represented by the fixed role/workflow definition and
provenance is signed in the description.

The domain remains `Bittrees Work Item Event v1\n` plus sorted canonical JSON
from `shared/signed-action.mjs`. The envelope remains exactly
`{event, signature, keyId}`. Keys are Ed25519 with SPKI public keys; key ID is
SHA-256 DER SPKI. Verification pins issuer/key/audience out of band, requires a
matching payload digest, an initial work revision, issuance within 15 minutes
and event expiry at most 24 hours after issuance. Unknown fields, keys, changed
source snapshots, source attempts to set done/accepted/completion evidence,
auto-start and wrong event domains deny. No unsigned/session/cookie fallback.

All keys under `tests/fixtures/research-work-keys.json` are **public test keys**,
not operational credentials. The unused prototype human-validator key is removed.
No production trust, source mapping, environment flag or key enrollment is set.

## Canonical ownership and fixture boundary

```text
Research work.created (audience CRM)
  -> CRM verifies pinned source key and exact server-side scope mapping
  -> CRM registers the source workId and initial work item
  -> CRM signs its own work.assigned outbox event (audience Workflow)
  -> Workflow owns the paused run and completion
  -> CRM/Workflow and independent validators own validation and final status
```

`createResearchCrmIntakeFixture` is an explicit-opt-in admission recorder. It
captures only in-memory fixture acknowledgements with the original work ID and
source reference, pending receipt status and CRM defaults. It creates no actual
CRM task, outbox, Workflow run or publication. Its counters explicitly report
zero CRM writes, Workflow deliveries, validations, completions and publications.

Same fresh event returns its original acknowledgement. A new event ID with
identical work payload returns the same fixture acknowledgement; changed content
under either identity conflicts. Like canonical CRM intake, every replay still
requires current freshness, trust/mapping and source binding. Expired or uncertain
receipts hold for source reconciliation; this adds no automatic retry/re-signing.

**Superseded:** `signResearchAssignment`, `verifyResearchAssignment`, the direct
Workflow audience, `test-support/research-work-pilot.mjs`, and its Research-side
review/validation/publication processor are removed. Research does not accept
Workflow validation callbacks or mark work done. Even a rejected review is owned
by the CRM/Workflow path, not by a Research receipt state transition.

## Validation

Run `node --test scripts/research-work-source.test.mjs` (Node built-ins only).
The ordinary registry test glob includes it. Tests cover both work definitions,
canonical request/envelope fields, preserved work/contribution/publication IDs,
source/revision/content binding, replay/conflict behavior, strict initial states,
CRM mapping boundaries, unknown key/issuer/domain, stale input, old direct paths,
and the absence of Research validation/completion/publication processors.
