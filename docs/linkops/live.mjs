// Constructing this client does not start a worker or download any model assets.
export function browserEncoder(notes) {
  let worker,
    warmed = false,
    id = 0;
  const pending = new Map();
  function stop() {
    worker?.terminate();
    worker = undefined;
    warmed = false;
    for (const task of pending.values()) {
      clearTimeout(task.timeout);
      task.reject(new Error('encoder'));
    }
    pending.clear();
  }
  function start() {
    worker = new Worker(new URL('./encoder.worker.mjs', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const task = pending.get(data.id);
      if (!task) return;
      if (data.ready) {
        warmed = true;
        return;
      }
      clearTimeout(task.timeout);
      pending.delete(data.id);
      if (data.error) {
        task.reject(new Error(data.error));
        if (data.error === 'encoder') stop();
      } else task.resolve({ scores: data.scores, timeMs: data.timeMs });
    };
    worker.onerror = worker.onmessageerror = stop;
  }
  return {
    get ready() {
      return warmed;
    },
    stop,
    async score(prompt) {
      if (!worker) start();
      const key = ++id;
      return new Promise((resolve, reject) => {
        pending.set(key, { resolve, reject, timeout: setTimeout(stop, 120000) });
        worker.postMessage({ id: key, prompt, notes: warmed ? undefined : notes });
      });
    },
  };
}
