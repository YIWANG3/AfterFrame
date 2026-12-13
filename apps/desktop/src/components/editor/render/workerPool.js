// Workers of one kind, kept: made as they are needed, up to `cap` at a time, each given
// the next request once it has answered the last, and never ended once one has answered.
// The pixel reads (inMemoryCopy) have a pool and the encodes (encodeCanvas) another.
//
// Why kept. A worker that reads a canvas back holds a context on the GPU, and ending one
// (terminate(), or the garbage collector) makes the thread that ends it wait until the GPU
// process has finished that context's work. With the GPU taken by the window's frames
// (the save's spinner and the Frame tool's pending thumbnails, animated), that wait held
// the main thread for tens of seconds and the saves stood still: the workers were ended
// as they answered (PR #610's CI runs, 2026-12-13, reproduced with a software GPU). Nor is
// one let go without being ended: in Electron 43 a worker nobody references is never
// collected, so it would stay for the session, unused (and were it collected, the same
// wait would come back with it, at a moment no one chose).
//
// The worker's script answers each message `{ id, ...message }` with `{ id, ok, ... }`;
// an answer is matched to its request by the id. A request no worker is free for waits
// for the first that is, and the worker free last takes it. A request has no deadline
// here: the caller decides what a late answer means.
//
// A request that is not done rejects with an error whose `kind` says why:
// - "unavailable": no worker could start. One that fails before it ever answered (its
//   script refused or missing) has touched no GPU: it is ended, and the kind is
//   unavailable from then on (`available()`), where the callers do the work on the main
//   thread, as they did before.
// - "refused": the worker answered `ok: false`, or the message could not be posted. Only
//   that request is refused; the worker goes on.
// - "failed": the worker failed after it had answered before (it is put aside, kept, and
//   another is made in its place), or its answer could not be read here (a
//   `messageerror`: the worker has done the work and goes on to the next).

/**
 * @param {() => Worker} make  makes one worker of the kind (`new Worker(new URL(...))`
 *   must be written where Vite sees it, so the caller makes it)
 * @param {{ cap?: number }} options  the most workers there are at a time
 */
export function workerPool(make, { cap = 1 } = {}) {
  let unavailable = false;
  let lastId = 0;
  // The workers in service, each { worker, answered, id: the request it is on, or null }.
  const slots = new Set();
  // Those of them free for a request, the one free last at the end.
  const idle = [];
  // Workers that failed after they had answered: kept, given nothing.
  const aside = new Set();
  // Requests no worker has taken yet: { message, transfer, resolve, reject }.
  const queue = [];
  // Requests a worker has: id → { resolve, reject }.
  const waiting = new Map();

  const fault = (kind, message) => Object.assign(new Error(message), { kind });

  // A request refused before a worker had it: what it would have handed over is closed.
  const refuse = (request, error) => {
    for (const item of request.transfer) item?.close?.();
    request.reject(error);
  };

  function giveUp(error) {
    unavailable = true;
    while (queue.length) refuse(queue.shift(), error);
  }

  function start() {
    const worker = make();
    const slot = { worker, answered: false, id: null };
    worker.onmessage = (event) => {
      const data = event.data || {};
      slot.answered = true;
      if (!slots.has(slot)) {
        // From a worker put aside: no one waits for it.
        data.bitmap?.close?.();
        return;
      }
      const request = waiting.get(data.id);
      if (request) {
        waiting.delete(data.id);
        if (data.ok) request.resolve(data);
        else request.reject(fault("refused", data.error || "the worker could not do it"));
      } else {
        data.bitmap?.close?.();
      }
      if (slot.id === data.id) {
        slot.id = null;
        idle.push(slot);
        pump();
      }
    };
    // An answer that could not be read here (it fires instead of onmessage): the worker
    // has done the work, so it takes the next; the request it was on is refused.
    worker.onmessageerror = () => {
      slot.answered = true;
      if (!slots.has(slot) || slot.id == null) return;
      waiting.get(slot.id)?.reject(fault("failed", "the worker's answer could not be read"));
      waiting.delete(slot.id);
      slot.id = null;
      idle.push(slot);
      pump();
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      const error = fault(slot.answered ? "failed" : "unavailable", event.message || "the worker failed");
      if (slot.id != null) {
        waiting.get(slot.id)?.reject(error);
        waiting.delete(slot.id);
        slot.id = null;
      }
      slots.delete(slot);
      const at = idle.indexOf(slot);
      if (at >= 0) idle.splice(at, 1);
      if (!slot.answered) {
        // It never started, so it holds no context on the GPU: ending it waits for nothing.
        worker.terminate();
        giveUp(error);
      } else {
        aside.add(slot);
        pump();
      }
    };
    slots.add(slot);
    return slot;
  }

  function pump() {
    while (queue.length && !unavailable) {
      let slot = idle.pop();
      if (!slot) {
        if (slots.size >= cap) return;
        try {
          slot = start();
        } catch (error) {
          giveUp(Object.assign(error instanceof Error ? error : new Error(String(error)), { kind: "unavailable" }));
          return;
        }
      }
      const request = queue.shift();
      lastId += 1;
      const id = lastId;
      try {
        slot.worker.postMessage({ ...request.message, id }, request.transfer);
      } catch (error) {
        idle.push(slot);
        refuse(request, Object.assign(error instanceof Error ? error : new Error(String(error)), { kind: "refused" }));
        continue;
      }
      slot.id = id;
      waiting.set(id, { resolve: request.resolve, reject: request.reject });
    }
  }

  return {
    /**
     * Hands `message` (and `transfer`) to a worker; resolves to its answer's data when it
     * is `ok`, else rejects (the error's `kind` says why). Refused at once where the kind
     * is unavailable.
     */
    run(message, transfer = []) {
      return new Promise((resolve, reject) => {
        const request = { message, transfer, resolve, reject };
        if (unavailable) {
          refuse(request, fault("unavailable", "the worker could not start"));
          return;
        }
        queue.push(request);
        pump();
      });
    },
    available: () => !unavailable,
    // How many workers there are, in service and put aside (the unit tests).
    size: () => slots.size + aside.size,
  };
}
