import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeOpenfdaEvents, type OpenfdaItem } from '../scripts/openfda.ts';

const row = (over: Partial<OpenfdaItem>): OpenfdaItem => ({
  event_id: '99894',
  report_date: '20261001',
  recall_initiation_date: '20260923',
  recalling_firm: 'Berlin Seeds, Inc.',
  product_description: 'Alfalfa sprouting seed, 1 lb',
  reason_for_recall: 'Salmonella',
  distribution_pattern: 'Nationwide',
  classification: 'Class II',
  code_info: 'Lot SAL2-24JB',
  product_quantity: '100 bags',
  ...over,
});

test('rows of one recall event become a single item carrying every product and code', () => {
  const merged = mergeOpenfdaEvents([
    row({}),
    row({
      product_description: 'Alfalfa sprouting seed, 5 lb',
      code_info: 'Lot SAL2-25KC',
      classification: 'Class I',
      report_date: '20260930',
    }),
  ]);
  assert.equal(merged.length, 1);
  const [event] = merged;
  assert.equal(event.event_id, '99894');
  const lines = (event.product_description ?? '').split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /1 lb.*SAL2-24JB/, 'each product keeps its own lot code');
  assert.match(lines[1], /5 lb.*SAL2-25KC/);
  assert.equal(event.code_info, 'Lot SAL2-24JB; Lot SAL2-25KC');
  assert.equal(event.reason_for_recall, 'Salmonella');
  assert.equal(event.classification, 'Class I', 'most severe classification wins');
  assert.equal(event.report_date, '20260930', 'earliest report date');
  assert.equal(event.recalling_firm, 'Berlin Seeds, Inc.');
});

test('equal quantities of different products are both kept', () => {
  const [event] = mergeOpenfdaEvents([row({}), row({ product_description: 'Alfalfa sprouting seed, 5 lb' })]);
  assert.equal(event.product_quantity, '100 bags; 100 bags');
});

test('an unrecognised classification never outranks a real one', () => {
  const [event] = mergeOpenfdaEvents([
    row({ classification: 'Not Yet Classified' }),
    row({ product_description: 'Other', classification: 'Class III' }),
  ]);
  assert.equal(event.classification, 'Class III');
});

test('distinct events stay separate, in first-seen order', () => {
  const merged = mergeOpenfdaEvents([row({ event_id: '1' }), row({ event_id: '2' }), row({ event_id: '1' })]);
  assert.deepEqual(
    merged.map((m) => m.event_id),
    ['1', '2'],
  );
});

test('rows without an event id are never merged together', () => {
  const merged = mergeOpenfdaEvents([
    row({ event_id: undefined, product_description: 'A' }),
    row({ event_id: '', product_description: 'B' }),
  ]);
  assert.deepEqual(
    merged.map((m) => m.product_description),
    ['A', 'B'],
  );
});

test('a single-row event passes through unchanged', () => {
  const only = row({});
  assert.deepEqual(mergeOpenfdaEvents([only]), [only]);
});
