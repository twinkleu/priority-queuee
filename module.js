/**
 * module.js
 * -----------------------------------------------------------------------
 * A persistent (double-ended) Priority Queue.
 *
 * Supports: insert, extract_min, extract_max, peek, update, delete, is_empty
 *
 * DESIGN
 * ------
 * The queue is backed by two binary heaps that share the same set of
 * entries:
 *   - a MIN-heap (for extract_min / min side of peek)
 *   - a MAX-heap (for extract_max / max side of peek)
 *
 * The single "source of truth" for what's actually in the queue is the
 * `entries` Map (id -> {id, priority, value}). Heap nodes only store
 * {id, priority, version}. Every time an entry is inserted or updated,
 * its version counter increases. When we pop from a heap, we check
 * whether the popped node's version still matches the live entry's
 * version — if not, that heap node is "stale" (it refers to an item
 * that was deleted or has since been updated) and we simply discard it
 * and keep popping. This is the classic "lazy deletion" technique for
 * supporting efficient update()/delete() on a binary heap, which
 * normally only supports O(log n) removal of the root.
 *
 * Complexity (n = number of live entries, all amortized because of the
 * lazy cleanup of stale nodes):
 *   insert        O(log n)
 *   extract_min   O(log n) amortized
 *   extract_max   O(log n) amortized
 *   peek          O(log n) amortized (no removal of live items)
 *   update        O(log n) amortized (pushes a new heap node, marks old stale)
 *   delete        O(1) amortized  (marks entry gone; heap nodes cleaned up lazily)
 *   is_empty      O(1)
 *
 * PERSISTENCE
 * -----------
 * Only the `entries` map (the live items) is the durable state — heaps
 * are just an in-memory index and get rebuilt from `entries` on load.
 * After every mutating call we write the full entry list to a JSON
 * file (atomic write via a temp file + rename). On construction, if
 * the file exists, we load it back and rebuild both heaps.
 *
 * This keeps the persisted format simple and heap-implementation
 * agnostic: {"nextId": <number>, "entries": [{id, priority, value}, ...]}
 * -----------------------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Generic binary heap keyed by a comparator.
 * comparator(a, b) < 0  => a has higher priority than b (comes first)
 */
class BinaryHeap {
  constructor(comparator) {
    this._data = [];
    this._cmp = comparator;
  }

  size() {
    return this._data.length;
  }

  peek() {
    return this._data[0];
  }

  push(item) {
    this._data.push(item);
    this._bubbleUp(this._data.length - 1);
  }

  pop() {
    const top = this._data[0];
    const last = this._data.pop();
    if (this._data.length > 0) {
      this._data[0] = last;
      this._bubbleDown(0);
    }
    return top;
  }

  _bubbleUp(i) {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this._cmp(this._data[i], this._data[parent]) < 0) {
        [this._data[i], this._data[parent]] = [this._data[parent], this._data[i]];
        i = parent;
      } else {
        break;
      }
    }
  }

  _bubbleDown(i) {
    const n = this._data.length;
    while (true) {
      let best = i;
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      if (l < n && this._cmp(this._data[l], this._data[best]) < 0) best = l;
      if (r < n && this._cmp(this._data[r], this._data[best]) < 0) best = r;
      if (best !== i) {
        [this._data[i], this._data[best]] = [this._data[best], this._data[i]];
        i = best;
      } else {
        break;
      }
    }
  }
}

class PriorityQueue {
  /**
   * @param {Object} options
   * @param {string} [options.filePath] - where to persist state (JSON file)
   * @param {boolean} [options.autoPersist] - write to disk after every mutation (default true)
   */
  constructor(options = {}) {
    this.filePath = options.filePath || path.join(__dirname, 'data', 'pq_store.json');
    this.autoPersist = options.autoPersist !== false;

    this.entries = new Map();   // id -> {id, priority, value}
    this.versions = new Map();  // id -> current version number
    this.nextId = 1;

    this._load();
    this._rebuildHeaps();
  }

  // ---------------------------------------------------------------- //
  // Public API
  // ---------------------------------------------------------------- //

  /**
   * Insert a value with a given priority.
   * @returns {number} the generated id for this entry (needed for update/delete)
   */
  insert(value, priority) {
    this._validatePriority(priority);
    const id = this.nextId++;
    this.entries.set(id, { id, priority, value });
    this.versions.set(id, 0);
    this.minHeap.push({ id, priority, version: 0 });
    this.maxHeap.push({ id, priority, version: 0 });
    this._persist();
    return id;
  }

  /** Remove and return the entry with the lowest priority, or null if empty. */
  extract_min() {
    this._cleanTop(this.minHeap);
    if (this.minHeap.size() === 0) return null;
    const node = this.minHeap.pop();
    const entry = this.entries.get(node.id);
    this._forget(node.id);
    this._persist();
    return { id: entry.id, priority: entry.priority, value: entry.value };
  }

  /** Remove and return the entry with the highest priority, or null if empty. */
  extract_max() {
    this._cleanTop(this.maxHeap);
    if (this.maxHeap.size() === 0) return null;
    const node = this.maxHeap.pop();
    const entry = this.entries.get(node.id);
    this._forget(node.id);
    this._persist();
    return { id: entry.id, priority: entry.priority, value: entry.value };
  }

  /**
   * Look at (without removing) both the current min and max entries.
   * @returns {{min: object, max: object}|null} null if empty
   */
  peek() {
    if (this.is_empty()) return null;
    this._cleanTop(this.minHeap);
    this._cleanTop(this.maxHeap);
    const minEntry = this.entries.get(this.minHeap.peek().id);
    const maxEntry = this.entries.get(this.maxHeap.peek().id);
    return {
      min: { id: minEntry.id, priority: minEntry.priority, value: minEntry.value },
      max: { id: maxEntry.id, priority: maxEntry.priority, value: maxEntry.value },
    };
  }

  /**
   * Change the priority of an existing entry (found by id).
   * @returns {boolean} true if the entry existed and was updated
   */
  update(id, newPriority) {
    if (!this.entries.has(id)) return false;
    this._validatePriority(newPriority);

    const entry = this.entries.get(id);
    entry.priority = newPriority;

    const newVersion = (this.versions.get(id) || 0) + 1;
    this.versions.set(id, newVersion);

    // Old heap nodes for this id are now stale and will be skipped
    // lazily; push fresh nodes reflecting the new priority/version.
    this.minHeap.push({ id, priority: newPriority, version: newVersion });
    this.maxHeap.push({ id, priority: newPriority, version: newVersion });

    this._persist();
    return true;
  }

  /**
   * Remove a specific entry by id (not necessarily the min or max).
   * @returns {boolean} true if the entry existed and was removed
   */
  delete(id) {
    if (!this.entries.has(id)) return false;
    this._forget(id);
    this._persist();
    return true;
  }

  /** @returns {boolean} true if the queue has no live entries */
  is_empty() {
    return this.entries.size === 0;
  }

  /** @returns {number} number of live entries currently in the queue */
  size() {
    return this.entries.size;
  }

  // ---------------------------------------------------------------- //
  // Internal helpers
  // ---------------------------------------------------------------- //

  _validatePriority(priority) {
    if (typeof priority !== 'number' || Number.isNaN(priority)) {
      throw new TypeError('priority must be a finite number');
    }
  }

  _forget(id) {
    this.entries.delete(id);
    this.versions.delete(id);
  }

  _isStale(node) {
    if (!this.entries.has(node.id)) return true;
    return this.versions.get(node.id) !== node.version;
  }

  /** Discard any stale nodes sitting at the root of the given heap. */
  _cleanTop(heap) {
    while (heap.size() > 0 && this._isStale(heap.peek())) {
      heap.pop();
    }
  }

  _rebuildHeaps() {
    this.minHeap = new BinaryHeap((a, b) => a.priority - b.priority);
    this.maxHeap = new BinaryHeap((a, b) => b.priority - a.priority);
    for (const e of this.entries.values()) {
      this.minHeap.push({ id: e.id, priority: e.priority, version: 0 });
      this.maxHeap.push({ id: e.id, priority: e.priority, version: 0 });
    }
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        if (raw.trim().length === 0) return;
        const data = JSON.parse(raw);
        this.nextId = data.nextId || 1;
        for (const e of data.entries || []) {
          this.entries.set(e.id, { id: e.id, priority: e.priority, value: e.value });
          this.versions.set(e.id, 0);
        }
      }
    } catch (err) {
      // Corrupt or unreadable store: start fresh rather than crash.
      // eslint-disable-next-line no-console
      console.error(`[PriorityQueue] could not load "${this.filePath}": ${err.message}. Starting empty.`);
    }
  }

  _persist() {
    if (!this.autoPersist) return;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const data = {
      nextId: this.nextId,
      entries: Array.from(this.entries.values()),
    };

    // Write-to-temp-then-rename for a crash-safer (near-atomic) write.
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
    fs.renameSync(tmpPath, this.filePath);
  }
}

module.exports = PriorityQueue;
