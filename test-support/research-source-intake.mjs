// Fixture CRM admission recorder only. No CRM task, outbox, Workflow run or database write.
import {digest,exact,uuid} from '../lib/research-work-event.mjs';
import {RESEARCH_WORK_ENABLED,RESEARCH_ISSUER,CRM_INTAKE_URL,verifyResearchCreation} from '../lib/research-work-source.mjs';

export function createResearchCrmIntakeFixture({enabled=RESEARCH_WORK_ENABLED,publicKey,mapping,readSource,now=Date.now}={}) {
  if(enabled!==true) throw Error('Research source intake fixture disabled');
  exact(mapping,['issuer','sourceRef','workspaceId','projectId','ownerId']);
  if(mapping.issuer!==RESEARCH_ISSUER || ![mapping.workspaceId,mapping.projectId,mapping.ownerId].every(uuid) || typeof readSource!=='function') throw Error('Reviewed fixture mapping required');
  mapping=structuredClone(mapping);
  const events=new Map(),works=new Map();
  return {
    kind:'fixture-only',endpoint:CRM_INTAKE_URL,
    intake(request) {
      exact(request,['url','method','headers','body']);exact(request.headers,['content-type']);
      if(request.url!==CRM_INTAKE_URL || request.method!=='POST' || request.headers['content-type']!=='application/json') throw Error('CRM signed intake only');
      const envelope=request.body;
      // Canonical CRM intake rechecks freshness, source and mapping even on replay.
      const event=verifyResearchCreation(envelope,{publicKey,source:readSource(envelope?.event?.payload?.workItem?.sourceRef?.id),now:now()});
      const w=event.payload.workItem;
      if(digest(w.sourceRef)!==digest(mapping.sourceRef) || w.projectId!==mapping.projectId || w.ownerId!==mapping.ownerId) throw Error('CRM mapping denied');
      const fingerprint=digest(envelope),content=digest({issuer:event.issuer,payload:event.payload});
      const oldEvent=events.get(event.eventId),oldWork=works.get(event.workId);
      if(oldEvent){if(oldEvent.fingerprint!==fingerprint)throw Error('Event ID conflict');return structuredClone(oldEvent.receipt);}
      if(oldWork && oldWork.content!==content) throw Error('Work ID conflict');
      // A receipt acknowledges only fixture admission. CRM owns status and emits its own event.
      const receipt=oldWork?.receipt??{version:1,fixtureOnly:true,sourceEventId:event.eventId,
        workId:w.workId,workRevision:1,sourceRef:structuredClone(w.sourceRef),status:'pending',
        crmDefaults:{revision:1,status:'assigned',evidence:[],reviewState:'pending',autoStart:false}};
      works.set(event.workId,{content,receipt});events.set(event.eventId,{fingerprint,receipt});
      return structuredClone(receipt);
    },
    counts(){return {recordedWorkIds:works.size,recordedEvents:events.size,crmWrites:0,workflowDeliveries:0,validations:0,completions:0,publications:0};},
  };
}
