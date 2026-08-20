/**
 * example.js
 * A small runnable demo of the PriorityQueue module.
 * Run with: node example.js
 */

'use strict';

const path = require('path');
const PriorityQueue = require('./module');

const demoStorePath = path.join(__dirname, 'data', 'example_store.json');
const pq = new PriorityQueue({ filePath: demoStorePath });

console.log('--- Inserting jobs (lower number = more urgent) ---');
const idA = pq.insert('Send password-reset email', 3);
const idB = pq.insert('Process refund', 1);
const idC = pq.insert('Generate weekly report', 5);
const idD = pq.insert('Flush cache', 2);
console.log(`inserted ids: ${idA}, ${idB}, ${idC}, ${idD}`);

console.log('\n--- peek ---');
console.log(pq.peek());

console.log('\n--- update: bump "Generate weekly report" to urgent (priority 0) ---');
pq.update(idC, 0);
console.log(pq.peek());

console.log('\n--- delete "Flush cache" ---');
pq.delete(idD);

console.log('\n--- draining queue via extract_min ---');
while (!pq.is_empty()) {
  console.log(pq.extract_min());
}

console.log('\nis_empty ->', pq.is_empty());

console.log('\n--- refill and demonstrate extract_max ---');
pq.insert('low priority task', 10);
pq.insert('high priority task', 1);
pq.insert('mid priority task', 5);
console.log('extract_max ->', pq.extract_max());
console.log('extract_min ->', pq.extract_min());

console.log(`\nState persisted to: ${demoStorePath}`);
console.log('Re-run this script or delete that file to see persistence in action.');
