// 메모리 AsyncStorage 대역. fail 훅으로 읽기·쓰기 오류를 주입한다.
const store = new Map();
const hooks = { failSetFor: null, failGetFor: null, failRemoveFor: null };
const AsyncStorage = {
  async getItem(k) {
    if (hooks.failGetFor && hooks.failGetFor(k)) throw new Error('fake getItem fail');
    return store.has(k) ? store.get(k) : null;
  },
  async setItem(k, v) {
    if (hooks.failSetFor && hooks.failSetFor(k, v)) throw new Error('fake setItem fail');
    store.set(k, v);
  },
  async removeItem(k) {
    if (hooks.failRemoveFor && hooks.failRemoveFor(k)) throw new Error('fake removeItem fail');
    store.delete(k);
  },
  async getAllKeys() {
    return [...store.keys()];
  },
  async multiGet(keys) {
    return keys.map((k) => [k, store.has(k) ? store.get(k) : null]);
  },
  async multiSet(pairs) {
    for (const [k, v] of pairs) store.set(k, v);
  },
  async multiRemove(keys) {
    for (const k of keys) store.delete(k);
  },
};
function reset() {
  store.clear();
  hooks.failSetFor = null;
  hooks.failGetFor = null;
  hooks.failRemoveFor = null;
}
module.exports = { __esModule: true, default: AsyncStorage, store, hooks, reset };
