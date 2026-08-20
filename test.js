/**
 * test.js
 * Lightweight assertion-based tests (no external test framework needed).
 * Run with: node test.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PriorityQueue = require('./module');

const TEST_STORE = path.join(__dirname, 'data', 'test_store.json');

function freshQueue(autoPersist = true) {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  return new PriorityQueue({ filePath: TEST_STORE, autoPersist });
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok - ${name}`);
  } catch (err) {
    console.error(`  FAIL - ${name}`);
    console.error(`    ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('PriorityQueue tests');

test('is_empty is true for a new queue', () => {
  const pq = freshQueue();
  assert.strictEqual(pq.is_empty(), true);
  assert.strictEqual(pq.peek(), null);
  assert.strictEqual(pq.extract_min(), null);
  assert.strictEqual(pq.extract_max(), null);
});

test('insert then is_empty is false, size tracks correctly', () => {
  const pq = freshQueue();
  pq.insert('a', 5);
  assert.strictEqual(pq.is_empty(), false);
  assert.strictEqual(pq.size(), 1);
});

test('peek returns correct min and max without removing items', () => {
  const pq = freshQueue();
  pq.insert('low', 1);
  pq.insert('mid', 5);
  pq.insert('high', 10);
  const p = pq.peek();
  assert.strictEqual(p.min.priority, 1);
  assert.strictEqual(p.max.priority, 10);
  assert.strictEqual(pq.size(), 3); // nothing removed
});

test('extract_min returns items in ascending priority order', () => {
  const pq = freshQueue();
  [5, 1, 4, 2, 3].forEach((p) => pq.insert(`item-${p}`, p));
  const order = [];
  while (!pq.is_empty()) order.push(pq.extract_min().priority);
  assert.deepStrictEqual(order, [1, 2, 3, 4, 5]);
});

test('extract_max returns items in descending priority order', () => {
  const pq = freshQueue();
  [5, 1, 4, 2, 3].forEach((p) => pq.insert(`item-${p}`, p));
  const order = [];
  while (!pq.is_empty()) order.push(pq.extract_max().priority);
  assert.deepStrictEqual(order, [5, 4, 3, 2, 1]);
});

test('interleaved extract_min / extract_max on the same queue', () => {
  const pq = freshQueue();
  [10, 20, 30, 40, 50].forEach((p) => pq.insert(`item-${p}`, p));
  assert.strictEqual(pq.extract_min().priority, 10);
  assert.strictEqual(pq.extract_max().priority, 50);
  assert.strictEqual(pq.extract_min().priority, 20);
  assert.strictEqual(pq.extract_max().priority, 40);
  assert.strictEqual(pq.extract_min().priority, 30);
  assert.strictEqual(pq.is_empty(), true);
});

test('update changes an item priority and reorders correctly', () => {
  const pq = freshQueue();
  const idLow = pq.insert('was-low', 1);
  pq.insert('mid', 5);
  pq.insert('high', 10);

  const ok = pq.update(idLow, 100); // now the highest priority
  assert.strictEqual(ok, true);
  assert.strictEqual(pq.extract_max().id, idLow);
});

test('update on a non-existent id returns false', () => {
  const pq = freshQueue();
  assert.strictEqual(pq.update(9999, 1), false);
});

test('delete removes a specific item and it is skipped by extraction', () => {
  const pq = freshQueue();
  const id1 = pq.insert('a', 1);
  const id2 = pq.insert('b', 2);
  const id3 = pq.insert('c', 3);

  assert.strictEqual(pq.delete(id2), true);
  assert.strictEqual(pq.size(), 2);

  const order = [];
  while (!pq.is_empty()) order.push(pq.extract_min().id);
  assert.deepStrictEqual(order, [id1, id3]);
});

test('delete on a non-existent id returns false', () => {
  const pq = freshQueue();
  assert.strictEqual(pq.delete(9999), false);
});

test('insert rejects non-numeric priorities', () => {
  const pq = freshQueue();
  assert.throws(() => pq.insert('bad', 'not-a-number'));
});

test('state persists across separate PriorityQueue instances (file-based durability)', () => {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  const pq1 = new PriorityQueue({ filePath: TEST_STORE });
  pq1.insert('first', 3);
  pq1.insert('second', 1);
  pq1.insert('third', 2);

  // Simulate a process restart: brand new instance reading the same file.
  const pq2 = new PriorityQueue({ filePath: TEST_STORE });
  assert.strictEqual(pq2.size(), 3);
  assert.strictEqual(pq2.extract_min().value, 'second');
  assert.strictEqual(pq2.extract_min().value, 'third');
  assert.strictEqual(pq2.extract_min().value, 'first');
});

test('persisted file reflects deletes and updates after reload', () => {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  const pq1 = new PriorityQueue({ filePath: TEST_STORE });
  const id1 = pq1.insert('keep', 1);
  const id2 = pq1.insert('remove-me', 2);
  pq1.update(id1, 50);
  pq1.delete(id2);

  const pq2 = new PriorityQueue({ filePath: TEST_STORE });
  assert.strictEqual(pq2.size(), 1);
  const only = pq2.extract_min();
  assert.strictEqual(only.id, id1);
  assert.strictEqual(only.priority, 50);
});

console.log(`\n${passed} test(s) passed.`);
if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
