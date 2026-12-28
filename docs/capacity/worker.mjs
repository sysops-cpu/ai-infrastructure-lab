import { compare } from '../engine/capacity.mjs';
self.onmessage = ({ data: { id, config } }) => {
  try {
    self.postMessage({ id, result: compare(config) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
