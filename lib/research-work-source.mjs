import {randomUUID} from 'node:crypto';
import {digest, exact, uuid, signEnvelope, verifyWorkEvent, EVENT_DOMAIN} from './research-work-event.mjs';

export const RESEARCH_WORK_ENABLED = false;
export const RESEARCH_ISSUER = 'https://research.bittrees.org';
export const WORKFLOW_AUDIENCE = 'https://workflow.bittrees.org';
const criterion = (id, statement, evidenceType) => ({id, statement, evidenceType, required:true});
const definitions = {
  'research.evidence-review': {
    label:'evidence-reviewer', resource:'project:research:role:evidence-reviewer', riskClass:'internal-draft',
    criteria:[
      criterion('source-provenance','Identify each source, its provenance and the exact source revision reviewed.','source-receipt'),
      criterion('claim-source-match','Match each factual claim to the cited source passage.','citation'),
      criterion('scope','Keep the review within the requested research scope.','exact-outcome'),
      criterion('uncertainty','Disclose uncertainty, limitations and conflicting evidence.','exact-outcome'),
      criterion('supported-conclusion','Do not draw a conclusion unsupported by the cited evidence.','human-decision'),
    ],
  },
  'research.publication-review': {
    // Researcher is the role; editorial review is its duty in this pinned workflow.
    label:'researcher', resource:'project:research:role:researcher', riskClass:'external-write',
    criteria:[
      criterion('exact-copy','Review the exact publication copy, including its scope and uncertainty disclosures.','exact-outcome'),
      criterion('citations','Verify citations support the exact copy and identify the reviewed source revisions.','citation'),
      criterion('rights','Confirm rights, attribution and permission for all proposed publication material.','source-receipt'),
      criterion('reviewer-approval','Obtain independent reviewer approval and an explicit human publication decision.','human-decision'),
    ],
  },
};
export function researchDefinition(type) {
  if (!Object.hasOwn(definitions,type)) throw Error('Unknown research work type');
  return structuredClone(definitions[type]);
}
export function normalizeResearchSource(value) {
  exact(value,['id','revision','projectId','title','description','publicationCopy','citations','rights']);
  if (!uuid(value.id) || !uuid(value.projectId) || !Number.isSafeInteger(value.revision) || value.revision<1) throw Error('Invalid source revision');
  for(const field of ['title','description','publicationCopy','rights']) if(typeof value[field]!=='string' || value[field].length>16000) throw Error('Invalid source text');
  if(!value.title.trim() || !Array.isArray(value.citations) || value.citations.length>100) throw Error('Invalid source');
  for(const citation of value.citations) {
    exact(citation,['url','revision','passage']);
    let url;try{url=new URL(citation.url);}catch{throw Error('Invalid citation');}
    if(url.protocol!=='https:' || url.username || url.password || typeof citation.revision!=='string' || !citation.revision.trim() || typeof citation.passage!=='string' || citation.passage.length>16000) throw Error('Invalid citation');
  }
  return structuredClone(value); // Text is data: it cannot replace the fixed role, workflow or criteria.
}
export function defineResearchWork({source,workType,workId=randomUUID(),ownerId,now=Date.now()}) {
  source=normalizeResearchSource(source);
  const definition=researchDefinition(workType);
  if(!uuid(workId)||!uuid(ownerId)||!Number.isSafeInteger(now)) throw Error('Invalid work identity');
  const at=new Date(now).toISOString();
  return {version:1,workId,revision:1,source:'research',
    sourceRef:{kind:'research-contribution',id:source.id,revision:source.revision,projectId:source.projectId},
    title:source.title,description:source.description,projectId:source.projectId,ownerId,
    requiredRole:{label:definition.label,resource:definition.resource,workflowId:workType,workflowRevision:1},
    acceptanceCriteria:definition.criteria,riskClass:definition.riskClass,reviewMode:'human',priority:'normal',
    dueAt:null,expiresAt:null,dependsOn:[],parentWorkId:null,status:'assigned',createdAt:at,updatedAt:at};
}
export function signResearchAssignment({workItem,workType,source,privateKey,eventId=randomUUID(),now=Date.now()}) {
  const expected=defineResearchWork({source,workType,workId:workItem.workId,ownerId:workItem.ownerId,now:Date.parse(workItem.createdAt)});
  if(digest(expected)!==digest(workItem)) throw Error('Work definition mismatch');
  const event={version:1,eventId,eventType:'work.assigned',workId:workItem.workId,workRevision:workItem.revision,
    occurredAt:new Date(now).toISOString(),issuer:RESEARCH_ISSUER,audience:WORKFLOW_AUDIENCE,issuedAt:now,expiresAt:now+24*60*60_000,
    payload:{workItem:structuredClone(workItem),workType,sourceDigest:digest(normalizeResearchSource(source))}};
  event.payloadDigest=digest(event.payload);
  return signEnvelope('event',event,privateKey,EVENT_DOMAIN);
}
export function verifyResearchAssignment(envelope,{publicKey,source,now=Date.now()}) {
  const event=verifyWorkEvent(envelope,{publicKey,issuer:RESEARCH_ISSUER,audience:WORKFLOW_AUDIENCE,now});
  const {workItem,workType,sourceDigest}=event.payload;
  const expected=defineResearchWork({source,workType,workId:event.workId,ownerId:workItem.ownerId,now:Date.parse(workItem.createdAt)});
  if(event.workRevision!==expected.revision || sourceDigest!==digest(normalizeResearchSource(source)) || digest(expected)!==digest(workItem)) throw Error('Source or work revision conflict');
  return event;
}
