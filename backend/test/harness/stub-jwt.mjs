export default { sign: (payload) => `token-for-${payload.id}`, verify: () => ({}) };
