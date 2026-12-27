const version = 2;

export function save(state) {
  const action = state.action
    ? { ...state.action, hit: [...state.action.hit] }
    : null;
  return JSON.stringify({
    version,
    data: { ...state, action },
  });
}

export function resume(serialized) {
  const { version: format, data } = JSON.parse(serialized);
  if (version !== format) throw new Error('Unsupported checkpoint');
  if (!Array.isArray(data.enemies) || !Array.isArray(data.pending)) {
    throw new Error('Incomplete checkpoint');
  }
  if (data.action) {
    data.action.hit = new Set(data.action.hit.map(Number));
  }
  return data;
}
