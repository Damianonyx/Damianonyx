export class Events {
  constructor() {
    this._map = new Map();
  }

  on(name, fn) {
    let set = this._map.get(name);
    if (!set) {
      set = new Set();
      this._map.set(name, set);
    }
    set.add(fn);
    return () => this.off(name, fn);
  }

  off(name, fn) {
    const set = this._map.get(name);
    if (set) set.delete(fn);
  }

  emit(name, data) {
    const set = this._map.get(name);
    if (!set) return;
    for (const fn of set) fn(data);
  }
}
