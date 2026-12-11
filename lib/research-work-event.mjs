import {createHash, createPrivateKey, createPublicKey, sign, verify} from 'node:crypto';
import {canonical} from '../shared/signed-action.mjs';

export {canonical};
export const EVENT_DOMAIN = 'Bittrees Work Item Event v1\n';
export const VALIDATION_DOMAIN = 'Bittrees Work Validation v1\n';
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function exact(value, fields) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) throw Error('Invalid fields');
}
export function keyId(publicKey) {
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Ed25519 required');
  return createHash('sha256').update(key.export({type:'spki', format:'der'})).digest('hex');
}
export function signEnvelope(field, value, privateKey, domain) {
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Ed25519 required');
  const publicKey = createPublicKey(key).export({type:'spki',format:'pem'});
  return {[field]: structuredClone(value), keyId:keyId(publicKey),
    signature:sign(null, Buffer.from(domain + canonical(value)), key).toString('base64')};
}
export function verifyEnvelope(envelope, {field, domain, publicKey, issuer, audience, now, lifetime}) {
  exact(envelope, [field,'keyId','signature']);
  if (envelope.keyId !== keyId(publicKey)) throw Error('Unknown key');
  const value = envelope[field];
  if (!value || value.issuer !== issuer || value.audience !== audience) throw Error('Wrong source or audience');
  if (!Number.isSafeInteger(value.issuedAt) || !Number.isSafeInteger(value.expiresAt) ||
      Math.abs(now - value.issuedAt) > 15 * 60_000 || value.expiresAt <= now ||
      value.expiresAt <= value.issuedAt || value.expiresAt - value.issuedAt > lifetime) throw Error('Expired or stale signature');
  if (typeof envelope.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature) ||
      !verify(null, Buffer.from(domain + canonical(value)), createPublicKey(publicKey), Buffer.from(envelope.signature,'base64'))) throw Error('Invalid signature');
  return structuredClone(value);
}
export function verifyWorkEvent(envelope, trust) {
  const event = verifyEnvelope(envelope, {...trust, field:'event',domain:EVENT_DOMAIN,lifetime:24*60*60_000});
  exact(event,['version','eventId','eventType','workId','workRevision','occurredAt','issuer','audience','issuedAt','expiresAt','payloadDigest','payload']);
  if (event.version !== 1 || !uuid(event.eventId) || !uuid(event.workId) ||
      event.eventType !== 'work.assigned' || !Number.isSafeInteger(event.workRevision) || event.workRevision < 1 ||
      new Date(event.issuedAt).toISOString() !== event.occurredAt || event.payloadDigest !== digest(event.payload)) throw Error('Invalid work event');
  exact(event.payload,['workItem','workType','sourceDigest']);
  if (!hex(event.payload.sourceDigest)) throw Error('Invalid source digest');
  return event;
}
export function verifyHumanValidation(envelope, trust) {
  const v = verifyEnvelope(envelope, {...trust,field:'validation',domain:VALIDATION_DOMAIN,lifetime:5*60_000});
  exact(v,['version','kind','issuer','audience','workId','workRevision','workflowId','workflowRevision','runId','resultDigest','evidenceDigest','validatorId','validatorRevision','validatorKind','validatorPrincipal','generatorPrincipal','decision','criteriaResults','approvalRef','decidedAt','issuedAt','expiresAt','keyId']);
  if (v.version !== 1 || v.kind !== 'work-validation' || v.keyId !== envelope.keyId ||
      !uuid(v.workId) || !uuid(v.runId) || !hex(v.resultDigest) || !hex(v.evidenceDigest) ||
      v.validatorId !== trust.validatorId || v.validatorRevision !== trust.validatorRevision ||
      v.validatorKind !== 'human' || !v.validatorPrincipal?.startsWith('person:') || !uuid(v.validatorPrincipal.slice(7)) ||
      !v.generatorPrincipal?.startsWith('agent:') || !uuid(v.generatorPrincipal.slice(6)) || v.validatorPrincipal === v.generatorPrincipal ||
      !['accepted','rejected'].includes(v.decision) || typeof v.approvalRef !== 'string' || !v.approvalRef.trim() ||
      new Date(v.issuedAt).toISOString() !== v.decidedAt || !Array.isArray(v.criteriaResults)) throw Error('Invalid human validation');
  for (const criterion of v.criteriaResults) {
    exact(criterion,['criterionId','met','evidenceDigest']);
    if (typeof criterion.criterionId !== 'string' || typeof criterion.met !== 'boolean' || !hex(criterion.evidenceDigest)) throw Error('Invalid criteria evidence');
  }
  return v;
}
