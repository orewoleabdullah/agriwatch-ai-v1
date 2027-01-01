export const COOP_SNAPSHOTS_BUCKET = 'coop-snapshots';
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024; // 2 MB
export const DEFAULT_SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour

const ALLOWED_SNAPSHOT_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const ALLOWED_EXT_RE = /^(jpg|jpeg|png|webp)$/;

export interface StorageBucketLike {
  upload: (
    path: string,
    fileBody: Blob | Uint8Array | ArrayBuffer,
    options?: { contentType?: string; upsert?: boolean; cacheControl?: string }
  ) => Promise<{ data: { path: string } | null; error: { message: string } | null }>;
  createSignedUrl: (
    path: string,
    expiresIn: number
  ) => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
  remove: (
    paths: string[]
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
}

export interface SupabaseStorageClientLike {
  storage: {
    from: (bucketId: string) => StorageBucketLike;
  };
}

function assertSafeSegment(value: string, label: string): string {
  const trimmed = String(value || '').trim();
  if (!SAFE_SEGMENT_RE.test(trimmed)) {
    throw new Error(`Invalid storage path segment for ${label}.`);
  }
  return trimmed;
}

/**
 * Builds a canonical user-scoped Storage key matching the RLS policy in
 * `002_storage_coop_snapshots.sql`: `<user_id>/<house_id>/<scan_id>.jpg`.
 */
export function buildSnapshotPath(
  userId: string,
  houseId: string,
  scanId: string,
  ext: 'jpg' | 'jpeg' | 'png' | 'webp' = 'jpg'
): string {
  const safeUser = assertSafeSegment(userId, 'userId');
  const safeHouse = assertSafeSegment(houseId, 'houseId');
  const safeScan = assertSafeSegment(scanId, 'scanId');
  const safeExt = ext.toLowerCase();
  if (!ALLOWED_EXT_RE.test(safeExt)) {
    throw new Error(`Unsupported snapshot file extension "${ext}".`);
  }
  return `${safeUser}/${safeHouse}/${safeScan}.${safeExt}`;
}

/**
 * Rejects base64 data URLs, absolute URLs, traversal (`..`), and mismatched user prefixes.
 */
export function isValidSnapshotPath(path: string, expectedUserId?: string): boolean {
  if (!path || typeof path !== 'string') return false;
  const trimmed = path.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return false;
  if (/^data:/i.test(trimmed) || /^https?:\/\//i.test(trimmed)) return false;
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('..')) return false;

  const segments = trimmed.split('/');
  if (segments.length !== 3) return false;
  const [uid, houseId, fileName] = segments;
  if (!SAFE_SEGMENT_RE.test(uid) || !SAFE_SEGMENT_RE.test(houseId)) return false;
  if (!/^[a-zA-Z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$/i.test(fileName)) return false;
  if (expectedUserId && uid !== expectedUserId) return false;
  return true;
}

/**
 * Uploads a resized snapshot Blob to the private `coop-snapshots` bucket.
 * Never writes base64 strings into Postgres — returns only the relative `imagePath`.
 */
export async function uploadSnapshotToStorage(
  client: SupabaseStorageClientLike,
  params: {
    userId: string;
    houseId: string;
    scanId: string;
    blob: Blob;
    upsert?: boolean;
  }
): Promise<{ imagePath: string }> {
  const mime = (params.blob.type || 'image/jpeg').toLowerCase();
  if (!ALLOWED_SNAPSHOT_MIMES.has(mime)) {
    throw new Error(`Unsupported snapshot MIME type "${mime}". Allowed: JPEG, PNG, or WebP.`);
  }
  if (params.blob.size <= 0) {
    throw new Error('Snapshot blob is empty.');
  }
  if (params.blob.size > MAX_SNAPSHOT_BYTES) {
    throw new Error(
      `Snapshot exceeds the 2 MB Storage limit (${Math.round(params.blob.size / 1024)} KB).`
    );
  }

  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const targetPath = buildSnapshotPath(params.userId, params.houseId, params.scanId, ext);

  const { data, error } = await client.storage.from(COOP_SNAPSHOTS_BUCKET).upload(targetPath, params.blob, {
    contentType: mime,
    upsert: Boolean(params.upsert),
    cacheControl: '3600',
  });
  if (error || !data?.path) {
    throw new Error(error?.message || 'Failed to upload snapshot to private Storage.');
  }
  return { imagePath: data.path };
}

/**
 * Generates a short-lived signed URL for a private `coop-snapshots` object path.
 */
export async function createSnapshotSignedUrl(
  client: SupabaseStorageClientLike,
  imagePath: string,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS
): Promise<string> {
  if (!isValidSnapshotPath(imagePath)) {
    throw new Error('Invalid snapshot storage path (base64 data URLs and traversal are rejected).');
  }
  const safeTtl = Math.max(60, Math.min(24 * 60 * 60, Math.round(expiresInSeconds || DEFAULT_SIGNED_URL_TTL_SECONDS)));
  const { data, error } = await client.storage
    .from(COOP_SNAPSHOTS_BUCKET)
    .createSignedUrl(imagePath, safeTtl);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Failed to create signed URL for snapshot.');
  }
  return data.signedUrl;
}

/**
 * Removes a snapshot object from `coop-snapshots` after validating its path.
 */
export async function deleteSnapshotFromStorage(
  client: SupabaseStorageClientLike,
  imagePath: string,
  expectedUserId?: string
): Promise<void> {
  if (!isValidSnapshotPath(imagePath, expectedUserId)) {
    throw new Error('Refusing to delete invalid or unauthorized snapshot path.');
  }
  const { error } = await client.storage.from(COOP_SNAPSHOTS_BUCKET).remove([imagePath]);
  if (error) {
    throw new Error(error.message || 'Failed to delete snapshot from private Storage.');
  }
}
