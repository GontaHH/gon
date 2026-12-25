// テスト用：Netlify Blobs の代わり（メモリ上）
export function memoryStore() {
  const data = new Map();
  let version = 0;
  return {
    async getWithMetadata(key) {
      const entry = data.get(key);
      return entry ? { data: JSON.parse(entry.json), etag: entry.etag, metadata: {} } : null;
    },
    async setJSON(key, value, { onlyIfNew, onlyIfMatch } = {}) {
      const entry = data.get(key);
      if ((onlyIfNew && entry) || (onlyIfMatch && entry?.etag !== onlyIfMatch)) return { modified: false };
      const etag = `"${(version += 1)}"`;
      data.set(key, { json: JSON.stringify(value), etag });
      return { modified: true, etag };
    },
    async delete(key) {
      data.delete(key);
    },
    async list({ prefix = "" } = {}) {
      const keys = [...data.keys()].filter((key) => key.startsWith(prefix));
      return { blobs: keys.map((key) => ({ key })), directories: [] };
    },
    keys: () => [...data.keys()],
    size: () => data.size,
  };
}
