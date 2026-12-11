// Test-only, in-memory receiver. No CRM, Roles, network or publication adapter exists.
import {randomUUID} from 'node:crypto';
import {digest, uuid, verifyHumanValidation} from '../lib/research-work-event.mjs';
import {RESEARCH_WORK_ENABLED, RESEARCH_ISSUER, WORKFLOW_AUDIENCE, verifyResearchAssignment, normalizeResearchSource} from '../lib/research-work-source.mjs';

export const RECEIPT_STATUSES=Object.freeze(['pending','in_review','accepted','rejected','published','failed']);
export function createResearchFixture({enabled=RESEARCH_WORK_ENABLED,publicKey,validationTrust,readSource,now=Date.now}={}) {
  if(enabled!==true) throw Error('Research work pilot disabled');
  if(typeof readSource!=='function') throw Error('Fixture source required');
  const records=new Map(),events=new Map(),runs=new Map();
  const get=id=>{const r=records.get(id);if(!r)throw Error('Unknown work');return r;};
  const current=r=>{
    // Assignment freshness was checked on intake; later decisions have their own clock.
    if(digest(normalizeResearchSource(readSource(r.work.sourceRef.id)))!==r.envelope.event.payload.sourceDigest)throw Error('Source revision conflict');
  };
  const match=(r,expected)=>{if(r.revision!==expected)throw Error('Stale receipt revision');current(r);};
  function receipt(r) {
    return {version:1,fixtureOnly:true,eventId:r.envelope.event.eventId,workId:r.work.workId,workRevision:r.work.revision,
      sourceRef:structuredClone(r.work.sourceRef),sourceDigest:r.envelope.event.payload.sourceDigest,
      workflowId:r.work.requiredRole.workflowId,workflowRevision:r.work.requiredRole.workflowRevision,runId:r.runId,
      revision:r.revision,status:r.status,resultDigest:r.resultDigest,evidenceDigest:r.evidenceDigest,
      validationDigest:r.validationDigest,humanDecisionRef:r.humanDecisionRef,failureCode:r.failureCode,updatedAt:r.updatedAt};
  }
  const update=(r,status)=>{r.status=status;r.revision++;r.updatedAt=new Date(now()).toISOString();return receipt(r);};
  const verifyDecision=(r,envelope)=>{
    const v=verifyHumanValidation(envelope,{...validationTrust,issuer:WORKFLOW_AUDIENCE,audience:RESEARCH_ISSUER,now:now()});
    const expected={workId:r.work.workId,workRevision:r.work.revision,workflowId:r.work.requiredRole.workflowId,
      workflowRevision:r.work.requiredRole.workflowRevision,runId:r.runId,resultDigest:r.resultDigest,evidenceDigest:r.evidenceDigest};
    if(Object.entries(expected).some(([k,value])=>v[k]!==value) || v.generatorPrincipal!==r.generatorPrincipal)throw Error('Validation binding conflict');
    const ids=r.work.acceptanceCriteria.map(c=>c.id);
    if(v.criteriaResults.length!==ids.length || new Set(v.criteriaResults.map(c=>c.criterionId)).size!==ids.length ||
      ids.some(id=>!v.criteriaResults.some(c=>c.criterionId===id)) ||
      v.criteriaResults.some(c=>c.evidenceDigest!==r.evidenceDigest) ||
      v.decision==='accepted' && v.criteriaResults.some(c=>!c.met))throw Error('Criteria not satisfied');
    return v;
  };
  return {
    kind:'fixture-only',
    receive(envelope) {
      // An accepted event's identical retry recovers only its original acknowledgement.
      // It neither starts a new run nor authorizes a current-revision/status mutation.
      const fingerprint=digest(envelope),existing=events.get(envelope?.event?.eventId);
      if(existing){if(existing.fingerprint!==fingerprint)throw Error('Event ID conflict');return structuredClone(existing.result);}
      const event=verifyResearchAssignment(envelope,{publicKey,source:readSource(envelope?.event?.payload?.workItem?.sourceRef?.id),now:now()});
      const work=event.payload.workItem,runKey=work.workId+':'+work.requiredRole.workflowRevision;
      if(runs.has(runKey)||records.has(work.workId))throw Error('Duplicate work run');
      const r={envelope:structuredClone(envelope),work,runId:randomUUID(),revision:1,status:'pending',
        resultDigest:null,evidenceDigest:null,validationDigest:null,humanDecisionRef:null,failureCode:null,updatedAt:new Date(now()).toISOString()};
      records.set(work.workId,r);runs.set(runKey,r.runId);
      const result=receipt(r);events.set(event.eventId,{fingerprint,result});return structuredClone(result);
    },
    beginReview(workId,{expectedRevision,result,evidence,generatorPrincipal}) {
      const r=get(workId);match(r,expectedRevision);
      if(r.status!=='pending')throw Error('Review already submitted; successor work required');
      if(typeof generatorPrincipal!=='string'||(!generatorPrincipal.startsWith('agent:')||!uuid(generatorPrincipal.slice(6))))throw Error('Invalid generator');
      // Publication review binds its exact source copy; caller/model cannot substitute it.
      if(r.work.requiredRole.workflowId==='research.publication-review' &&
        digest(result)!==digest({copy:readSource(r.work.sourceRef.id).publicationCopy,citations:readSource(r.work.sourceRef.id).citations,rights:readSource(r.work.sourceRef.id).rights}))throw Error('Exact publication copy required');
      r.resultDigest=digest(result);r.evidenceDigest=digest(evidence);r.generatorPrincipal=generatorPrincipal;
      return update(r,'in_review');
    },
    validate(workId,{expectedRevision,envelope}) {
      const r=get(workId);match(r,expectedRevision);
      if(r.status!=='in_review')throw Error('No pending review');
      const v=verifyDecision(r,envelope);
      r.validation=structuredClone(envelope);r.validationDigest=digest(envelope);r.humanDecisionRef=v.approvalRef;
      return update(r,v.decision);
    },
    recordFixturePublication(workId,{expectedRevision,humanDecision}) {
      const r=get(workId);match(r,expectedRevision);
      if(r.work.requiredRole.workflowId!=='research.publication-review' || r.status!=='accepted')throw Error('Human publication decision required');
      // Reverify pinned signed human approval and exact content. This only records a synthetic status.
      const accepted=verifyDecision(r,r.validation),decision=verifyDecision(r,humanDecision);
      if(decision.decision!=='accepted'||accepted.decision!=='accepted' || decision.approvalRef===accepted.approvalRef)throw Error('Separate human publication decision required');
      r.validationDigest=digest(humanDecision);r.humanDecisionRef=decision.approvalRef;
      return update(r,'published');
    },
    fail(workId,{expectedRevision,code}) {
      const r=get(workId);match(r,expectedRevision);
      if(!['pending','in_review'].includes(r.status)||!['fixture-review-failed','fixture-validation-unavailable'].includes(code))throw Error('Invalid failure');
      r.failureCode=code;return update(r,'failed');
    },
    status(workId){return receipt(get(workId));},
    counts(){return {workItems:records.size,reviews:[...records.values()].filter(r=>r.resultDigest).length,validations:[...records.values()].filter(r=>r.validation).length,receipts:records.size};},
  };
}
