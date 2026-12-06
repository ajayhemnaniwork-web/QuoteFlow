import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogItemMatches, serviceAreaCoversProject, supplierMatchSummary } from '../src/supplier-matching.js';

test('catalog matching handles shared trade terms while rejecting unrelated items', () => {
  assert.equal(catalogItemMatches(
    { package_name: 'HVAC equipment', scope_description: 'Air handling units and ductwork' },
    { item_name: 'Air handling equipment', description: 'Commercial HVAC systems' }
  ), true);
  assert.equal(catalogItemMatches(
    { package_name: 'Roofing membrane', scope_description: '' },
    { item_name: 'Electrical switchgear', description: 'Panel boards and transformers' }
  ), false);
});

test('service area matching requires the project location to include the full service region', () => {
  assert.equal(serviceAreaCoversProject('King County Washington', 'Seattle, King County, Washington'), true);
  assert.equal(serviceAreaCoversProject('King County Washington', 'Seattle, Oregon'), false);
});

test('supplier matching requires discoverability, service coverage and at least one catalog item match', () => {
  const profile = { is_discoverable: true };
  const catalog = [{ item_name: 'Commercial HVAC', description: 'Air conditioning systems' }];
  const request = [{ package_name: 'HVAC equipment' }];
  assert.deepEqual(supplierMatchSummary(profile, catalog, ['Washington'], request, 'Seattle, Washington'), {
    matched_item_count: 1
  });
  assert.equal(supplierMatchSummary({ is_discoverable: false }, catalog, ['Washington'], request, 'Seattle, Washington'), null);
  assert.equal(supplierMatchSummary(profile, catalog, ['Oregon'], request, 'Seattle, Washington'), null);
  assert.equal(supplierMatchSummary(profile, catalog, ['Washington'], [{ package_name: 'Roofing' }], 'Seattle, Washington'), null);
});
