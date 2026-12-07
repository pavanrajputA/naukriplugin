// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectHeader, rowToRecord, normalizeRecord, dedupeKeys, isValidRecord, mergeInto, mobileDigits } from '../lib/fields.js';

test('detects header row below title rows and maps Naukri-style headers', () => {
  const rows = [
    ['Resdex Export - 04 Dec 2026'],
    [],
    ['Name', 'Email ID', 'Mobile No.', 'Current Designation', 'Current Company', 'Total Experience', 'Current Location', 'Preferred Locations', 'Key Skills', 'Current CTC (INR Lacs)', 'Notice Period', 'Something Else'],
    ['Asha Verma', 'asha@example.com', 9876543210, 'QA Lead', 'Acme', '7 Years', 'Pune', 'Pune, Mumbai', 'Selenium, Java', '18', '30 Days', 'x'],
  ];
  const h = detectHeader(rows);
  assert.equal(h.headerRow, 2);
  assert.equal(h.map.name, 0);
  assert.equal(h.map.email, 1);
  assert.equal(h.map.mobile, 2);
  assert.equal(h.map.currentCtc, 9, 'prefix match for "Current CTC (INR Lacs)"');
  assert.equal(h.map.preferredLocation, 7);
  assert.deepEqual(h.ignored, ['Something Else']);
  const rec = normalizeRecord(rowToRecord(rows[3], h.map));
  assert.equal(rec.mobile, '9876543210', 'numeric cell kept as exact digits');
  assert.equal(rec.currentLocation, 'Pune');
  assert.equal(rec.relevantExperience, '', 'missing fields stay blank');
});

test('combines experience years/months and falls back to PG/UG for education', () => {
  const rows = [['Candidate Name', 'Experience (Years)', 'Experience (Months)', 'UG Degree', 'PG Degree'], ['Ravi', 5, 3, 'B.Tech', 'MBA']];
  const h = detectHeader(rows);
  const rec = rowToRecord(rows[1], h.map);
  assert.equal(rec.totalExperience, '5 Years 3 Months');
  assert.equal(rec.education, 'MBA');
});

test('rejects sheets without a name/contact column', () => {
  assert.equal(detectHeader([['Foo', 'Bar'], [1, 2]]), null);
});

test('masked and placeholder values become blank, never guessed', () => {
  const rec = normalizeRecord({ name: ' Neha  K ', mobile: '98XXXXXX10', email: 'N/A', noticePeriod: '-', profileUrl: 'javascript:alert(1)' });
  assert.equal(rec.name, 'Neha K');
  assert.equal(rec.mobile, '');
  assert.equal(rec.email, '');
  assert.equal(rec.noticePeriod, '');
  assert.equal(rec.profileUrl, '');
});

test('dedupe keys: profile id, lower-cased email, last 10 mobile digits', () => {
  const k = dedupeKeys(normalizeRecord({ profileId: 'ABC123', email: 'Asha@Example.com', mobile: '+91 98765-43210' }));
  assert.deepEqual(k, { keyProfileId: 'abc123', keyEmail: 'asha@example.com', keyMobile: '9876543210' });
  assert.equal(mobileDigits('12345'), '');
});

test('validity and merge-without-overwrite', () => {
  assert.equal(isValidRecord(normalizeRecord({ designation: 'Dev' })), false);
  assert.equal(isValidRecord(normalizeRecord({ email: 'a@b.co' })), true);
  const existing = normalizeRecord({ name: 'A', company: 'Old Co' });
  const changed = mergeInto(existing, normalizeRecord({ name: 'B', company: 'New Co', skills: 'Go' }));
  assert.equal(changed, true);
  assert.equal(existing.name, 'A');
  assert.equal(existing.company, 'Old Co');
  assert.equal(existing.skills, 'Go');
});

test('fallback key only from name + company/designation', () => {
  assert.equal(dedupeKeys(normalizeRecord({ name: 'Only Name' })).keyFallback, undefined);
  assert.equal(dedupeKeys(normalizeRecord({ name: 'Divakar', currentLocation: 'Noida', totalExperience: '4y 6m' })).keyFallback, '~|divakar|noida|4y 6m');
  assert.equal(dedupeKeys(normalizeRecord({ name: 'Ravi  K', company: 'Acme' })).keyFallback, 'ravi k|acme|');
});
