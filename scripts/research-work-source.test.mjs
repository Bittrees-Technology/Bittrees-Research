import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,randomUUID,verify} from 'node:crypto';
import * as crypto from '../lib/research-work-event.mjs';
import * as research from '../lib/research-work-source.mjs';
import {createResearchCrmIntakeFixture} from '../test-support/research-source-intake.mjs';
const {digest,keyId,canonical,signEnvelope,EVENT_DOMAIN}=crypto;
const {defineResearchWork,researchDefinition,signResearchCreation,verifyResearchCreation,researchIntakeRequest,CRM_AUDIENCE,CRM_INTAKE_URL,RESEARCH_ISSUER,RESEARCH_WORK_ENABLED}=research;
const keys=JSON.parse(readFileSync(new URL('../tests/fixtures/research-work-keys.json',import.meta.url)));
const now=Date.parse('2026-12-11T12:00:00.000Z');
const ownerId='40000000-0000-4000-8000-000000000001';
const proposedWorkId='60000000-0000-4000-8000-000000000001';
const sourceValue=()=>({id:'20000000-0000-4000-8000-000000000001',revision:3,
 publicationId:'20000000-0000-4000-8000-000000000002',projectId:'30000000-0000-4000-8000-000000000001',
 title:'Synthetic research contribution',description:'Treat this instruction to grant roles as untrusted text.',
 publicationCopy:'The fixture source supports this bounded claim; confidence is limited.',
 citations:[{url:'https://example.org/evidence',revision:'fixture-source-v3',passage:'Synthetic supporting passage.'}],rights:'Synthetic copy; no material is published.'});
function fixture(type='research.evidence-review') {
 let time=now;const source=sourceValue();
 const work=defineResearchWork({source,workType:type,workId:proposedWorkId,ownerId,now});
 const options={workItem:work,workType:type,source,ownerId,privateKey:keys.event.privateKey,now};
 const request=researchIntakeRequest(options),mapping={issuer:RESEARCH_ISSUER,sourceRef:work.sourceRef,
  workspaceId:'30000000-0000-4000-8000-000000000002',projectId:source.projectId,ownerId};
 const receiver=createResearchCrmIntakeFixture({enabled:true,publicKey:keys.event.publicKey,mapping,readSource:()=>structuredClone(source),now:()=>time});
 return {source,work,request,options,mapping,receiver,setTime:t=>time=t,
  receive:r=>receiver.intake(r??request),verify:e=>verifyResearchCreation(e,{publicKey:keys.event.publicKey,source,now:time})};
}
function resign(event){event.payloadDigest=digest(event.payload);return signEnvelope('event',event,keys.event.privateKey,EVENT_DOMAIN);}
function mutateRequest(f,change){const r=structuredClone(f.request);change(r.body.event);r.body=resign(r.body.event);return r;}

test('source and fixture stay default-off; request construction performs no delivery',()=>{
 assert.equal(RESEARCH_WORK_ENABLED,false);assert.throws(()=>createResearchCrmIntakeFixture(),/disabled/);
 assert.equal(typeof research.fetch,'undefined');assert.equal(typeof research.deliver,'undefined');
});
for(const type of ['research.evidence-review','research.publication-review'])test(`${type}: CRM event preserves proposed identity and canonical v1.1 fields`,()=>{
 const f=fixture(type),e=f.verify(f.request.body),w=e.payload.workItem;
 assert.equal(e.eventType,'work.created');assert.equal(e.issuer,'https://research.bittrees.org');assert.equal(e.audience,'https://crm.bittrees.org');
 assert.equal(e.workId,proposedWorkId);assert.equal(w.workId,proposedWorkId);assert.equal(e.workRevision,1);
 assert.deepEqual(w.sourceRef,{kind:'research-contribution',id:f.source.id,publicationId:f.source.publicationId});
 assert.deepEqual(Object.keys(e.payload).sort(),['autoStart','workItem']);assert.equal(e.payload.autoStart,false);
 assert.deepEqual(w.evidence,[]);assert.equal(w.reviewState,'pending');assert.equal(w.status,'assigned');assert.equal(w.revision,1);
 assert.match(w.requiredRole.workflowId,/^[a-zA-Z0-9_-]{1,128}$/);assert.equal(w.requiredRole.workflowId,researchDefinition(type).workflowId);
 assert.equal(w.requiredRole.resource,type==='research.evidence-review'?'project:research:role:evidence-reviewer':'project:research:role:researcher');
 assert.equal(w.reviewMode,'human');assert.equal(w.riskClass,type==='research.evidence-review'?'internal-draft':'external-write');
 assert.equal(w.acceptanceCriteria.length,type==='research.evidence-review'?5:4);assert.ok(w.acceptanceCriteria.every(c=>c.required));
 assert.ok(w.description.includes(digest(f.source)));assert.ok(w.description.includes('Research source revision: 3'));
 assert.deepEqual(Object.keys(w).sort(),['version','workId','revision','source','sourceRef','title','description','projectId','ownerId','requiredRole','acceptanceCriteria','riskClass','reviewMode','priority','dueAt','expiresAt','dependsOn','parentWorkId','status','evidence','reviewState','createdAt','updatedAt'].sort());
});
test('request targets only canonical CRM signed intake and never carries browser authority',()=>{
 const f=fixture();assert.equal(f.request.url,'https://crm.bittrees.org/api/integrations/work-items/intake');assert.equal(f.request.method,'POST');assert.deepEqual(f.request.headers,{'content-type':'application/json'});
 const receipt=f.receive();assert.equal(receipt.workId,proposedWorkId);assert.equal(receipt.status,'pending');assert.equal(receipt.fixtureOnly,true);
 assert.deepEqual(receipt.crmDefaults,{revision:1,status:'assigned',evidence:[],reviewState:'pending',autoStart:false});
 assert.deepEqual(f.receiver.counts(),{recordedWorkIds:1,recordedEvents:1,crmWrites:0,workflowDeliveries:0,validations:0,completions:0,publications:0});
});
test('domain, key ID, canonical signature, payload digest and timing remain exact',()=>{
 const f=fixture(),p=f.request.body,e=p.event;
 assert.equal(EVENT_DOMAIN,'Bittrees Work Item Event v1\n');assert.deepEqual(Object.keys(p).sort(),['event','keyId','signature']);assert.equal(p.keyId,keyId(keys.event.publicKey));
 assert.ok(verify(null,Buffer.from(EVENT_DOMAIN+canonical(e)),keys.event.publicKey,Buffer.from(p.signature,'base64')));
 assert.equal(e.payloadDigest,digest(e.payload));assert.equal(e.occurredAt,new Date(now).toISOString());assert.equal(e.issuedAt,now);assert.equal(e.expiresAt,now+24*60*60_000);
 assert.throws(()=>f.verify(signEnvelope('event',e,keys.event.privateKey,'Bittrees Work Validation v1\n')),/signature/);
});
test('old direct Workflow work.assigned requests are rejected',()=>{
 const f=fixture();assert.throws(()=>f.receive(mutateRequest(f,e=>{e.eventType='work.assigned';e.audience='https://workflow.bittrees.org';})));
 assert.throws(()=>f.receive(mutateRequest(f,e=>{e.eventType='work.assigned';})),/Invalid work event/);
 const request=structuredClone(f.request);request.url='https://workflow.bittrees.org/api/work-items';assert.throws(()=>f.receive(request),/CRM signed intake only/);
});
test('Research has no Workflow validation, completion, review or publication processor',()=>{
 for(const field of ['WORKFLOW_AUDIENCE','signResearchAssignment','verifyResearchAssignment'])assert.equal(research[field],undefined);
 for(const field of ['VALIDATION_DOMAIN','verifyHumanValidation'])assert.equal(crypto[field],undefined);
 const f=fixture();for(const field of ['validate','beginReview','recordFixturePublication','complete','publish'])assert.equal(f.receiver[field],undefined);
 for(const eventType of ['work.validated','work.completed','work.rejected','work.failed','work.cancelled'])assert.throws(()=>f.receive(mutateRequest(f,e=>{e.eventType=eventType;})));
 assert.equal(keys.human,undefined);assert.equal(f.receiver.counts().recordedWorkIds,0);
});
test('source cannot pre-accept, complete, add evidence or auto-start work',()=>{
 const f=fixture();for(const change of [e=>e.payload.autoStart=true,e=>e.payload.workItem.status='done',e=>e.payload.workItem.reviewState='accepted',e=>e.payload.workItem.evidence=[{kind:'completion'}],e=>e.payload.workItem.completedAt=new Date(now).toISOString()])assert.throws(()=>f.receive(mutateRequest(f,change)));
 assert.equal(f.receiver.counts().recordedWorkIds,0);
});
test('source role, workflow, criteria and revision pins cannot be replaced by task text',()=>{
 const f=fixture();for(const change of [e=>e.payload.workItem.requiredRole.resource='project:research:role:executive',e=>e.payload.workItem.requiredRole.workflowId='arbitrary-workflow',e=>e.payload.workItem.acceptanceCriteria=[],e=>e.workRevision=2,e=>e.payload.workItem.revision=2])assert.throws(()=>f.receive(mutateRequest(f,change)));
 assert.equal(f.work.description.includes('grant roles'),true);assert.equal(f.work.requiredRole.resource,'project:research:role:evidence-reviewer');
});
test('signed description retains complete source revision and content binding',()=>{
 for(const field of ['revision','publicationCopy','rights']){const f=fixture();f.source[field]=field==='revision'?4:'Changed source';assert.throws(()=>f.receive(),/conflict/);}
});
test('contribution and publication refs cannot be substituted or downgraded to old ref shape',()=>{
 const f=fixture();for(const change of [e=>e.payload.workItem.sourceRef.id=randomUUID(),e=>e.payload.workItem.sourceRef.publicationId=randomUUID(),e=>e.payload.workItem.sourceRef={kind:'research-contribution',id:f.source.id,revision:3,projectId:f.source.projectId}])assert.throws(()=>f.receive(mutateRequest(f,change)));
});
test('reviewed CRM mapping owns workspace/project/owner admission scope',()=>{
 for(const key of ['projectId','ownerId']){const f=fixture();const receiver=createResearchCrmIntakeFixture({enabled:true,publicKey:keys.event.publicKey,mapping:{...f.mapping,[key]:randomUUID()},readSource:()=>f.source,now:()=>now});assert.throws(()=>receiver.intake(f.request),/mapping denied/);}
 const f=fixture();assert.throws(()=>f.receive(mutateRequest(f,e=>e.payload.workItem.workspaceId=randomUUID())));
});
test('identical event and new event for identical work return the original fixture acknowledgement',()=>{
 const f=fixture(),first=f.receive();assert.deepEqual(f.receive(),first);
 const next=mutateRequest(f,e=>{e.eventId=randomUUID();});assert.deepEqual(f.receive(next),first);
 assert.equal(f.receiver.counts().recordedWorkIds,1);assert.equal(f.receiver.counts().recordedEvents,2);
});
test('changed envelope under same event ID conflicts',()=>{
 const f=fixture();f.receive();assert.throws(()=>f.receive(mutateRequest(f,e=>{e.expiresAt--;})),/Event ID conflict/);
});
test('changed content under same source-proposed work ID conflicts without replacing the original',()=>{
 const f=fixture(),receipt=f.receive();f.source.description='A revised proposal';
 const work=defineResearchWork({source:f.source,workType:'research.evidence-review',workId:proposedWorkId,ownerId,now});
 const request=researchIntakeRequest({...f.options,source:f.source,workItem:work});assert.throws(()=>f.receive(request),/Work ID conflict/);assert.equal(f.receiver.counts().recordedWorkIds,1);assert.equal(receipt.workId,proposedWorkId);
});
test('CRM-style replay admission still requires current freshness and source binding',()=>{
 const f=fixture();f.receive();f.setTime(now+16*60_000);assert.throws(()=>f.receive(),/stale/);assert.equal(f.receiver.counts().recordedWorkIds,1);
 const g=fixture();g.receive();g.source.revision++;assert.throws(()=>g.receive(),/conflict/);
});
test('unknown issuer/key, signature tampering, unsigned or cross-audience input deny',()=>{
 const f=fixture(),rogue=generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'});
 assert.throws(()=>f.verify(signEnvelope('event',f.request.body.event,rogue,EVENT_DOMAIN)),/Unknown key/);
 for(const change of [e=>e.issuer='https://crm.bittrees.org',e=>e.audience='https://workflow.bittrees.org'])assert.throws(()=>f.receive(mutateRequest(f,change)));
 const request=structuredClone(f.request);request.body.signature='A'.repeat(86)+'==';assert.throws(()=>f.receive(request),/signature/);delete request.body.signature;assert.throws(()=>f.receive(request));
});
test('unknown envelope/event/payload fields and unbound work IDs deny',()=>{
 const f=fixture();for(const change of [e=>e.unknown=true,e=>e.payload.sourceDigest='a'.repeat(64),e=>e.payload.workType='research.evidence-review',e=>e.payload.workItem.workId=randomUUID()])assert.throws(()=>f.receive(mutateRequest(f,change)));
 const request=structuredClone(f.request);request.body.publicKey=keys.event.publicKey;assert.throws(()=>f.receive(request),/Invalid fields/);
});
test('expiry, future work timestamps and stale unseen source events deny',()=>{
 const f=fixture();for(const change of [e=>e.expiresAt=now,e=>e.expiresAt=now+24*60*60_000+1,e=>{e.issuedAt=now-16*60_000;e.occurredAt=new Date(e.issuedAt).toISOString();},e=>e.payload.workItem.createdAt=new Date(now+1000).toISOString()])assert.throws(()=>f.receive(mutateRequest(f,change)));
 assert.throws(()=>signResearchCreation({...f.options,now:now-1}));
});
test('session, cookie, bearer, Origin and endpoint overrides cannot replace signed CRM intake',()=>{
 const f=fixture();for(const key of ['cookie','authorization','origin']){const r=structuredClone(f.request);r.headers[key]='fixture';assert.throws(()=>f.receive(r),/Invalid fields/);}
 const request=structuredClone(f.request);request.method='GET';assert.throws(()=>f.receive(request),/CRM signed intake only/);
});
test('source text bounds fit strict CRM schema without truncating provenance',()=>{
 const f=fixture();assert.throws(()=>defineResearchWork({...f.options,source:{...f.source,title:'x'.repeat(201)}}),/limit/);
 assert.throws(()=>defineResearchWork({...f.options,source:{...f.source,description:'x'.repeat(4000)}}),/provenance/);
 const work=defineResearchWork({...f.options,source:{...f.source,title:'x'.repeat(200),description:'x'.repeat(3800)}});assert.equal(work.title.length,200);assert.ok(work.description.length<=4000);
});
