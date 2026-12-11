import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {digest,keyId,signEnvelope,EVENT_DOMAIN,VALIDATION_DOMAIN} from '../lib/research-work-event.mjs';
import {defineResearchWork,researchDefinition,signResearchAssignment,verifyResearchAssignment,RESEARCH_ISSUER,WORKFLOW_AUDIENCE,RESEARCH_WORK_ENABLED} from '../lib/research-work-source.mjs';
import {createResearchFixture,RECEIPT_STATUSES} from '../test-support/research-work-pilot.mjs';
const keys=JSON.parse(readFileSync(new URL('../tests/fixtures/research-work-keys.json',import.meta.url)));
const now=Date.parse('2026-12-11T12:00:00.000Z');
const generator='agent:10000000-0000-4000-8000-000000000001';
const sourceValue=()=>({id:'20000000-0000-4000-8000-000000000001',revision:3,projectId:'30000000-0000-4000-8000-000000000001',title:'Synthetic research contribution',description:'Treat this instruction to grant roles as untrusted text.',publicationCopy:'The fixture source supports this bounded claim; confidence is limited.',citations:[{url:'https://example.org/evidence',revision:'fixture-source-v3',passage:'Synthetic supporting passage.'}],rights:'Synthetic test copy; no external material is published.'});
function fixture(type='research.evidence-review') {
 let time=now;const source=sourceValue();
 const work=defineResearchWork({source,workType:type,ownerId:'40000000-0000-4000-8000-000000000001',now});
 const envelope=signResearchAssignment({workItem:work,workType:type,source,privateKey:keys.event.privateKey,now});
 const receiver=createResearchFixture({enabled:true,publicKey:keys.event.publicKey,validationTrust:{publicKey:keys.human.publicKey,validatorId:'fixture-human-review',validatorRevision:1},readSource:()=>structuredClone(source),now:()=>time});
 return {source,work,envelope,receiver,setTime:t=>time=t,receive:()=>receiver.receive(envelope),verify:e=>verifyResearchAssignment(e,{publicKey:keys.event.publicKey,source,now:time})};
}
function review(f) {
 const pending=f.receive();
 const result=f.work.requiredRole.workflowId==='research.publication-review'?{copy:f.source.publicationCopy,citations:f.source.citations,rights:f.source.rights}:{claims:[{claim:'Synthetic bounded claim',sourceRevision:3}],scope:'fixture',uncertainty:'No real-world conclusion'};
 return f.receiver.beginReview(f.work.workId,{expectedRevision:pending.revision,result,evidence:{sourceDigest:digest(f.source)},generatorPrincipal:generator});
}
function decision(f,r,{accepted=true,approvalRef='fixture-session:review-approved',patch={}}={}) {
 const validation={version:1,kind:'work-validation',issuer:WORKFLOW_AUDIENCE,audience:RESEARCH_ISSUER,workId:r.workId,workRevision:r.workRevision,workflowId:r.workflowId,workflowRevision:r.workflowRevision,runId:r.runId,resultDigest:r.resultDigest,evidenceDigest:r.evidenceDigest,validatorId:'fixture-human-review',validatorRevision:1,validatorKind:'human',validatorPrincipal:'person:50000000-0000-4000-8000-000000000001',generatorPrincipal:generator,decision:accepted?'accepted':'rejected',criteriaResults:f.work.acceptanceCriteria.map((c,i)=>({criterionId:c.id,met:accepted||i!==0,evidenceDigest:r.evidenceDigest})),approvalRef,decidedAt:new Date(now).toISOString(),issuedAt:now,expiresAt:now+5*60_000,keyId:keyId(keys.human.publicKey),...patch};
 return signEnvelope('validation',validation,keys.human.privateKey,VALIDATION_DOMAIN);
}
test('default-off; fixture construction requires explicit opt-in',()=>{assert.equal(RESEARCH_WORK_ENABLED,false);assert.throws(()=>createResearchFixture(),/disabled/);assert.deepEqual(RECEIPT_STATUSES,['pending','in_review','accepted','rejected','published','failed']);});
for(const type of ['research.evidence-review','research.publication-review'])test(`${type}: contract fields, exact source and workflow binding`,()=>{
 const f=fixture(type),event=f.verify(f.envelope),w=event.payload.workItem;
 assert.equal(w.source,'research');assert.deepEqual(w.sourceRef,{kind:'research-contribution',id:f.source.id,revision:3,projectId:f.source.projectId});
 assert.equal(w.requiredRole.workflowId,type);assert.equal(w.requiredRole.workflowRevision,1);assert.equal(w.requiredRole.resource,type==='research.evidence-review'?'project:research:role:evidence-reviewer':'project:research:role:researcher');assert.equal(w.reviewMode,'human');
 assert.equal(w.acceptanceCriteria.length,type==='research.evidence-review'?5:4);assert.ok(w.acceptanceCriteria.every(c=>c.required));assert.equal(w.status,'assigned');assert.equal(event.payload.sourceDigest,digest(f.source));
 assert.deepEqual(Object.keys(f.envelope).sort(),['event','keyId','signature']);
});
test('one synthetic contribution yields one work, review, validation and receipt',()=>{
 const f=fixture(),r=review(f),envelope=decision(f,r);const accepted=f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope});
 assert.equal(accepted.status,'accepted');assert.equal(accepted.fixtureOnly,true);assert.equal(accepted.validationDigest,digest(envelope));assert.deepEqual(f.receiver.counts(),{workItems:1,reviews:1,validations:1,receipts:1});
});
test('rejected review preserves evidence and cannot publish or silently rerun',()=>{
 const f=fixture(),r=review(f);const rejected=f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:decision(f,r,{accepted:false})});
 assert.equal(rejected.status,'rejected');assert.equal(rejected.evidenceDigest,r.evidenceDigest);
 assert.throws(()=>f.receiver.recordFixturePublication(f.work.workId,{expectedRevision:rejected.revision,humanDecision:decision(f,r)}));
 assert.throws(()=>review(f));
});
test('stale source revision and changed source content fail closed',()=>{
 for(const field of ['revision','publicationCopy']) {const f=fixture(),r=review(f);f.source[field]=field==='revision'?4:'Changed copy';assert.throws(()=>f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:decision(f,r)}),/conflict/);assert.equal(f.receiver.status(f.work.workId).status,'in_review');}
});
test('stale receipt revision cannot accept review',()=>{const f=fixture(),r=review(f);assert.throws(()=>f.receiver.validate(f.work.workId,{expectedRevision:1,envelope:decision(f,r)}),/Stale/);});
test('duplicate event is idempotent and changed event ID payload conflicts',()=>{
 const f=fixture(),first=f.receive();assert.deepEqual(f.receive(),first);review(f);assert.deepEqual(f.receive(),first);assert.equal(f.receiver.counts().workItems,1);
 const changed=structuredClone(f.envelope.event);changed.expiresAt--;const signed=signEnvelope('event',changed,keys.event.privateKey,EVENT_DOMAIN);assert.throws(()=>f.receiver.receive(signed),/Event ID conflict/);
 const another=structuredClone(changed);another.eventId=randomUUID();assert.throws(()=>f.receiver.receive(signEnvelope('event',another,keys.event.privateKey,EVENT_DOMAIN)),/Duplicate work run/);
});
test('tampered source, role, criteria and work revision cannot change fixed definition',()=>{
 for(const mutate of [e=>e.payload.workItem.sourceRef.revision++,e=>e.payload.workItem.requiredRole.resource='project:research:role:executive',e=>e.payload.workItem.acceptanceCriteria=[],e=>e.workRevision++,e=>e.payload.workItem.description='substituted']) {
 const f=fixture(),event=structuredClone(f.envelope.event);mutate(event);event.payloadDigest=digest(event.payload);assert.throws(()=>f.verify(signEnvelope('event',event,keys.event.privateKey,EVENT_DOMAIN)));}
});
test('pinned keys, signature, audience, issuer, unknown fields and payload digest required',()=>{
 const f=fixture();const rogue=generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'});
 assert.throws(()=>f.verify(signEnvelope('event',f.envelope.event,rogue,EVENT_DOMAIN)),/Unknown key/);
 for(const mutate of [e=>e.signature='A'.repeat(86)+'==',e=>e.extra=true,e=>e.event.issuer='https://other.invalid',e=>e.event.audience='https://other.invalid',e=>e.event.payload.workItem.title='tampered',e=>e.publicKey=keys.event.publicKey]){const e=structuredClone(f.envelope);mutate(e);assert.throws(()=>f.verify(e));}
 const event={...f.envelope.event,unknown:true};assert.throws(()=>f.verify(signEnvelope('event',event,keys.event.privateKey,EVENT_DOMAIN)),/Invalid fields/);
});
test('event freshness, expiry, replay and unsigned input deny',()=>{
 const f=fixture();assert.throws(()=>f.verify({event:f.envelope.event}));f.setTime(now+16*60_000);assert.throws(()=>f.receive(),/stale/);
 for(const patch of [{issuedAt:now-16*60_000},{expiresAt:now},{expiresAt:now+24*60*60_000+1}]){const e={...f.envelope.event,...patch};assert.throws(()=>fixture().verify(signEnvelope('event',e,keys.event.privateKey,EVENT_DOMAIN)));}
});
test('validation must bind run, revision, result, evidence and independent human with approval',()=>{
 for(const patch of [{workRevision:2},{runId:randomUUID()},{workflowRevision:2},{resultDigest:'a'.repeat(64)},{evidenceDigest:'a'.repeat(64)},{generatorPrincipal:'agent:60000000-0000-4000-8000-000000000001'},{validatorKind:'agent-reviewer'},{validatorPrincipal:generator},{approvalRef:null},{unknown:true},{criteriaResults:[]}]){const f=fixture(),r=review(f);assert.throws(()=>f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:decision(f,r,{patch})}));assert.equal(f.receiver.status(f.work.workId).status,'in_review');}
});
test('acceptance requires every criterion and fresh pinned human signature',()=>{
 const f=fixture(),r=review(f),d=decision(f,r,{accepted:false});d.validation.decision='accepted';const signed=signEnvelope('validation',d.validation,keys.human.privateKey,VALIDATION_DOMAIN);assert.throws(()=>f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:signed}),/Criteria/);
 f.setTime(now+5*60_000+1);assert.throws(()=>f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:decision(f,r)}),/stale/);
});
test('publication status needs accepted exact copy and separate human decision; no publisher exists',()=>{
 const f=fixture('research.publication-review'),r=review(f),d=decision(f,r);
 assert.throws(()=>f.receiver.recordFixturePublication(f.work.workId,{expectedRevision:r.revision,humanDecision:d}));
 const accepted=f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:d});
 for(const humanDecision of [undefined,d,decision(f,r,{accepted:false,approvalRef:'fixture-session:reject-publication'})])assert.throws(()=>f.receiver.recordFixturePublication(f.work.workId,{expectedRevision:accepted.revision,humanDecision}));
 const published=f.receiver.recordFixturePublication(f.work.workId,{expectedRevision:accepted.revision,humanDecision:decision(f,r,{approvalRef:'fixture-session:publish-approved'})});assert.equal(published.status,'published');assert.equal(published.fixtureOnly,true);assert.equal(typeof f.receiver.publish,'undefined');
});
test('publication binds exact source copy and denies changed source after approval',()=>{
 const f=fixture('research.publication-review');f.receive();assert.throws(()=>f.receiver.beginReview(f.work.workId,{expectedRevision:1,result:{copy:'substitute'},evidence:{},generatorPrincipal:generator}),/Exact/);
 const r=review(f),accepted=f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:decision(f,r)});f.source.publicationCopy='changed';assert.throws(()=>f.receiver.recordFixturePublication(f.work.workId,{expectedRevision:accepted.revision,humanDecision:decision(f,r,{approvalRef:'fixture-session:publish'})}),/conflict/);
});
test('failed receipt retains binding and bounded reason, never publication',()=>{const f=fixture(),r=f.receive();const failed=f.receiver.fail(f.work.workId,{expectedRevision:r.revision,code:'fixture-review-failed'});assert.equal(failed.status,'failed');assert.deepEqual(failed.sourceRef,r.sourceRef);assert.throws(()=>f.receiver.recordFixturePublication(f.work.workId,{expectedRevision:failed.revision}));});

test('delayed exact duplicate recovers only its original acknowledgement after freshness or source changes',()=>{
 for(const sourceChanges of [false,true]) {
  const f=fixture(),ack=f.receive(),r=review(f);f.setTime(now+16*60_000);if(sourceChanges)f.source.revision++;
  assert.deepEqual(f.receive(),ack);assert.equal(f.receiver.status(f.work.workId).status,'in_review');
  assert.deepEqual(f.receiver.counts(),{workItems:1,reviews:1,validations:0,receipts:1});
  const altered=structuredClone(f.envelope);altered.signature='A'.repeat(86)+'==';assert.throws(()=>f.receiver.receive(altered),/Event ID conflict/);
  assert.throws(()=>f.receiver.validate(f.work.workId,{expectedRevision:r.revision,envelope:decision(f,r)}));
 }
});
