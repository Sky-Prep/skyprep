const DISPOSABLE_PREFIXES = [
  'skyprep.skychat.cache.',
  'skychat.cache.',
  'skyprep.skychat.chatbg.',
  'skychat.chatbg.',
];

const DRAFT_KEYS = ['skyprep:video-review-draft'];

type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>;

export function purgeDisposableStorage(target: StorageLike, includeDrafts = false): number {
  let freed = 0;
  try {
    const keys: string[] = [];
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (!key) continue;
      if (DISPOSABLE_PREFIXES.some((prefix) => key.startsWith(prefix))) keys.push(key);
      else if (includeDrafts && DRAFT_KEYS.includes(key)) keys.push(key);
    }
    for (const key of keys) {
      const value = target.getItem(key);
      if (value) freed += key.length + value.length;
      target.removeItem(key);
    }
  } catch {
    // Cleanup is best-effort; the caller still retries the write.
  }
  return freed;
}
