# Persistent Priority Queue

A double-ended priority queue (supports both `extract_min` and `extract_max`)
whose state survives process restarts via file-based (JSON) persistence.

## Requirements

- Node.js 14+ (no external dependencies — uses only the built-in `fs` and `path` modules)

## Setup

```bash
# no install step needed — zero dependencies
node example.js   # run the demo
npm test           # or: node test.js  — run the test suite
```

## API

```js
const PriorityQueue = require('./module');

const pq = new PriorityQueue({
  filePath: './data/pq_store.json', // optional, defaults to ./data/pq_store.json
  autoPersist: true,                // optional, defaults to true
});

const id = pq.insert(value, priority);  // -> id (number), used for update/delete
pq.extract_min();   // -> {id, priority, value} | null
pq.extract_max();   // -> {id, priority, value} | null
pq.peek();           // -> {min: {...}, max: {...}} | null   (no removal)
pq.update(id, newPriority); // -> boolean (false if id not found)
pq.delete(id);               // -> boolean (false if id not found)
pq.is_empty();                // -> boolean
pq.size();                     // -> number of live entries (extra helper, not required)
```

Lower `priority` numbers are treated as "smaller" (so `extract_min` returns
the item with the lowest number, e.g. priority `0` beats priority `5` — handy
for "0 = most urgent" style task queues). This is just a convention; you're
free to use negative numbers or invert your own scale.

## Implementation Notes

The queue keeps a single source of truth — a `Map` from id to
`{id, priority, value}` — and two **binary heaps** layered on top of it: a
min-heap and a max-heap, so both ends of the priority range are reachable in
`O(log n)`.

The tricky part of any priority queue assignment is `update` and `delete`,
because a plain binary heap only supports efficient removal of its *root*.
To support removing/updating an *arbitrary* item by id without maintaining
a full position-tracking index (which gets fiddly with two heaps sharing
state), this implementation uses **lazy deletion**:

- Every entry has a `version` counter, starting at `0`.
- `update(id, newPriority)` doesn't touch the old heap nodes in place —
  it bumps the entry's version, updates its priority in the `entries` map,
  and pushes a *new* heap node (with the new priority/version) onto both
  heaps. The old heap node for that id is now "stale."
- `delete(id)` simply removes the entry from the `entries` map. Any heap
  nodes referencing that id become stale.
- Whenever we look at the top of a heap (`peek`, `extract_min`,
  `extract_max`), we first pop off any stale nodes sitting at the root
  (their id is missing from `entries`, or their `version` doesn't match
  the live entry's current version) and discard them, before returning
  the real top.

This keeps every operation at `O(log n)` amortized, with no separate
position-tracking data structure needed, at the cost of some extra memory
for stale nodes until they're cleaned up (bounded by the number of updates
performed).

### Persistence

Only the `entries` map is persisted — the heaps are considered a rebuildable
in-memory index over it, not part of the durable state. After every
mutating call (`insert`, `update`, `delete`, `extract_min`, `extract_max`),
the current entry list is written to a JSON file (write-to-temp-file then
rename, for a crash-safer, near-atomic write). On construction, if that
file already exists, it's loaded and both heaps are rebuilt from it — so a
fresh `PriorityQueue` instance picks up exactly where the last one left off.

Persisted file shape:

```json
{
  "nextId": 5,
  "entries": [
    { "id": 1, "priority": 3, "value": "Send password-reset email" },
    { "id": 3, "priority": 0, "value": "Generate weekly report" }
  ]
}
```

*(A PostgreSQL-backed version would swap `_load`/`_persist` for `SELECT`
and `UPSERT`/`DELETE` statements against a single `pq_entries` table with
columns `id, priority, value`; everything above that layer — the heaps,
lazy-deletion logic, and public API — would stay identical.)*

## Real-World Use Cases for Priority Queues

- **OS process/task scheduling** — the CPU scheduler picks the next
  process to run based on priority (e.g., a "ready queue" ordered by
  nice value or deadline).
- **Dijkstra's / A\* shortest-path algorithms** — always expand the
  unvisited node with the smallest known distance next.
- **Event-driven simulation** — a discrete-event simulator processes
  events in timestamp order, using a min-priority-queue keyed by "when
  this event happens."
- **Bandwidth/QoS management & network routers** — high-priority packets
  (e.g., VoIP) get sent before lower-priority bulk traffic.
- **Job/task queues in backend systems** — e.g., a background-job worker
  picking the most urgent job first (this is close to your own stack:
  think a RabbitMQ/Redis-backed job queue with priority levels).
- **Huffman coding** — repeatedly merging the two lowest-frequency nodes
  requires a min-priority-queue.
- **Load balancers** — routing requests to the least-loaded server, kept
  as the "min" of a priority queue keyed by current load.
