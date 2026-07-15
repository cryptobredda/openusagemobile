import { readFile } from 'node:fs/promises';

const fixtureUrl = new URL('../contracts/fixtures/limits-v1.json', import.meta.url);
const document = JSON.parse(await readFile(fixtureUrl, 'utf8'));

const fail = (message) => {
  throw new Error(`Contract fixture invalid: ${message}`);
};

if (document.schema !== 'openusage.limits.v1') fail('unexpected schema');
if (Number.isNaN(Date.parse(document.generatedAt))) fail('generatedAt is not an ISO timestamp');
if (!document.providers || typeof document.providers !== 'object') fail('providers must be an object');
if (!Array.isArray(document.errors)) fail('errors must be an array');

for (const [providerId, provider] of Object.entries(document.providers)) {
  if (!providerId || !provider.displayName) fail(`provider ${providerId || '<empty>'} has no display name`);
  if (Number.isNaN(Date.parse(provider.fetchedAt))) fail(`${providerId}.fetchedAt is invalid`);
  if (Number.isNaN(Date.parse(provider.expiresAt))) fail(`${providerId}.expiresAt is invalid`);
  if (typeof provider.stale !== 'boolean') fail(`${providerId}.stale must be boolean`);
  if (!provider.resources || typeof provider.resources !== 'object') fail(`${providerId}.resources missing`);

  for (const [resourceId, resource] of Object.entries(provider.resources)) {
    if (!resource.unit) fail(`${providerId}.${resourceId}.unit missing`);
    if (resource.kind === 'consumption') {
      if (!Number.isFinite(resource.used)) fail(`${providerId}.${resourceId}.used missing`);
      if (resource.utilization != null && (resource.utilization < 0 || resource.utilization > 1)) {
        fail(`${providerId}.${resourceId}.utilization is outside 0..1`);
      }
    } else if (resource.kind === 'balance') {
      if (!Number.isFinite(resource.available)) fail(`${providerId}.${resourceId}.available missing`);
    } else {
      fail(`${providerId}.${resourceId}.kind is unknown`);
    }
    if (resource.expiresAt != null &&
        (!Array.isArray(resource.expiresAt) || resource.expiresAt.some((value) => Number.isNaN(Date.parse(value))))) {
      fail(`${providerId}.${resourceId}.expiresAt must be an ISO timestamp array`);
    }
  }
}

if (!document.providers['future-provider']?.resources?.customWindow) {
  fail('forward-compatibility sentinel is missing');
}

console.log(`Validated ${Object.keys(document.providers).length} providers in openusage.limits.v1 fixture.`);
