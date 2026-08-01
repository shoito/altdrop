// Insertion-order bounded Map. Keeps in-process caches from growing without
// bound on the serving origin, which is shared by every site.

/** Set a key, then evict the oldest entries until the map fits `max`. */
export function setBounded<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.set(key, value)
  while (map.size > max) {
    const oldest = map.keys().next()
    if (oldest.done) return
    map.delete(oldest.value)
  }
}
