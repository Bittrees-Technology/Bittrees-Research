import {randomUUID} from 'node:crypto';
import {digest, exact, uuid, signEnvelope, verifyWorkEvent, EVENT_DOMAIN} from './research-work-event.mjs';

export const RESEARCH_WORK_ENABLED = false;
export const RESEARCH_ISSUER = 'https://research.bittrees.org';
export const CRM_AUDIENCE = 'https://crm.bittrees.org';
export const CRM_INTAKE_URL = `${CRM_AUDIENCE}/api/integrations/work-items/intake`;
const criterion = (id, statement, evidenceType) => ({id, statement, evidenceType, required:true});
const definitions = {
  'research.evidence-review': {
    workflowId:'research-evidence-review-v1', label:'evidence-reviewer', resource:'project:research:role:evidence-reviewer', riskClass:'internal-draft',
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
    workflowId:'research-publication-review-v1', label:'researcher', resource:'project:research:role:researcher', riskClass:'external-write',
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
  exact(value,['id','revision','publicationId','projectId','title','description','publicationCopy','citations','rights']);
  if (!uuid(value.id) || !uuid(value.publicationId) || !uuid(value.projectId) || !Number.isSafeInteger(value.revision) || value.revision<1) throw Error('Invalid source revision');
  for(const field of ['title','description','publicationCopy','rights']) if(typeof value[field]!=='string' || value[field].length>16000) throw Error('Invalid source text');
  if(value.title.length>200 || value.description.length>4000) throw Error('CRM text limit exceeded');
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
  if(!uuid(workId)||!uuid(ownerId)||(!Number.isSafeInteger(now)||now<=0)) throw Error('Invalid work identity');
  const at=new Date(now).toISOString();
  // The strict v1.1 sourceRef has publication identity, not revision/digest fields.
  // Bind the entire source snapshot in signed, untrusted description metadata.
  const description=`${source.description}\n\nResearch source revision: ${source.revision}\nResearch source SHA-256: ${digest(source)}`;
  if(description.length>4000) throw Error('Description with source provenance exceeds CRM limit');
  return {version:1,workId,revision:1,source:'research',
    sourceRef:{kind:'research-contribution',id:source.id,publicationId:source.publicationId},
    title:source.title,description,projectId:source.projectId,ownerId,
    requiredRole:{label:definition.label,resource:definition.resource,workflowId:definition.workflowId,workflowRevision:1},
    acceptanceCriteria:definition.criteria,riskClass:definition.riskClass,reviewMode:'human',priority:'normal',
    dueAt:null,expiresAt:null,dependsOn:[],parentWorkId:null,status:'assigned',evidence:[],reviewState:'pending',createdAt:at,updatedAt:at};
}
export function signResearchCreation({workItem,workType,source,privateKey,eventId=randomUUID(),now=Date.now()}) {
  const expected=defineResearchWork({source,workType,workId:workItem.workId,ownerId:workItem.ownerId,now:Date.parse(workItem.createdAt)});
  if(now<Date.parse(workItem.createdAt) || digest(expected)!==digest(workItem)) throw Error('Work definition mismatch');
  const event={version:1,eventId,eventType:'work.created',workId:workItem.workId,workRevision:workItem.revision,
    occurredAt:new Date(now).toISOString(),issuer:RESEARCH_ISSUER,audience:CRM_AUDIENCE,issuedAt:now,expiresAt:now+24*60*60_000,
    payload:{workItem:structuredClone(workItem),autoStart:false}};
  event.payloadDigest=digest(event.payload);
  return signEnvelope('event',event,privateKey,EVENT_DOMAIN);
}
export function verifyResearchCreation(envelope,{publicKey,source,now=Date.now()}) {
  const event=verifyWorkEvent(envelope,{publicKey,issuer:RESEARCH_ISSUER,audience:CRM_AUDIENCE,now});
  const {workItem}=event.payload;
  const workType=Object.keys(definitions).find(type=>definitions[type].workflowId===workItem?.requiredRole?.workflowId);
  if(Date.parse(workItem?.createdAt)>event.issuedAt) throw Error('Future work timestamp');
  const expected=defineResearchWork({source,workType,workId:event.workId,ownerId:workItem.ownerId,now:Date.parse(workItem.createdAt)});
  if(event.workRevision!==expected.revision || digest(expected)!==digest(workItem)) throw Error('Source or work revision conflict');
  return event;
}

/** Descriptor only: no fetch, delivery worker or credential/session fallback. */
export function researchIntakeRequest(options) {
  return {url:CRM_INTAKE_URL,method:'POST',headers:{'content-type':'application/json'},body:signResearchCreation(options)};
}
