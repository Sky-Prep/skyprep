import { describe, expect, it } from 'vitest';
import { purgeDisposableStorage } from './storageCleanup';

class MemoryStorage {
  private data = new Map<string, string>();

  get length() {
    return this.data.size;
  }

  key(index: number) {
    return Array.from(this.data.keys())[index] ?? null;
  }

  getItem(key: string) {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.data.set(key, value);
  }

  removeItem(key: string) {
    this.data.delete(key);
  }
}

describe('purgeDisposableStorage', () => {
  it('removes chat caches and backgrounds without touching the session', () => {
    const storage = new MemoryStorage();
    storage.setItem('skyprep.skychat.session', 'session');
    storage.setItem('skyprep.skychat.cache.messages.one', 'cached messages');
    storage.setItem('skyprep.skychat.chatbg.one', 'background');
    storage.setItem('skyprep.skychat.pin.v1.one', 'pin');

    const freed = purgeDisposableStorage(storage);

    expect(freed).toBeGreaterThan(0);
    expect(storage.getItem('skyprep.skychat.session')).toBe('session');
    expect(storage.getItem('skyprep.skychat.pin.v1.one')).toBe('pin');
    expect(storage.getItem('skyprep.skychat.cache.messages.one')).toBeNull();
    expect(storage.getItem('skyprep.skychat.chatbg.one')).toBeNull();
  });

  it('removes the video draft only when drafts are included', () => {
    const storage = new MemoryStorage();
    storage.setItem('skyprep:video-review-draft', 'transcript');

    purgeDisposableStorage(storage);
    expect(storage.getItem('skyprep:video-review-draft')).toBe('transcript');

    purgeDisposableStorage(storage, true);
    expect(storage.getItem('skyprep:video-review-draft')).toBeNull();
  });
});
