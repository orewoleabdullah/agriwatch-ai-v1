import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSnapshotPath,
  COOP_SNAPSHOTS_BUCKET,
  createSnapshotSignedUrl,
  deleteSnapshotFromStorage,
  isValidSnapshotPath,
  MAX_SNAPSHOT_BYTES,
  uploadSnapshotToStorage,
  type SupabaseStorageClientLike,
} from './coopStorage.ts';

function makeMockStorageClient() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const client: SupabaseStorageClientLike = {
    storage: {
      from: (bucketId: string) => {
        calls.push({ method: 'from', args: [bucketId] });
        return {
          upload: async (path, blob, options) => {
            calls.push({ method: 'upload', args: [path, blob, options] });
            return { data: { path }, error: null };
          },
          createSignedUrl: async (path, expiresIn) => {
            calls.push({ method: 'createSignedUrl', args: [path, expiresIn] });
            return {
              data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucketId}/${path}?token=tok&exp=${expiresIn}` },
              error: null,
            };
          },
          remove: async (paths) => {
            calls.push({ method: 'remove', args: [paths] });
            return { data: paths, error: null };
          },
        };
      },
    },
  };
  return { client, calls };
}

test('buildSnapshotPath produces canonical user-prefix path and rejects traversal', () => {
  assert.equal(buildSnapshotPath('user-1', 'house_2', 'scan_3', 'jpg'), 'user-1/house_2/scan_3.jpg');
  assert.throws(() => buildSnapshotPath('../evil', 'house_2', 'scan_3'));
  assert.throws(() => buildSnapshotPath('user/1', 'house_2', 'scan_3'));
  assert.throws(() => buildSnapshotPath('user-1', 'house_2', 'scan_3', 'svg' as 'jpg'));
});

test('isValidSnapshotPath blocks base64 data URLs, absolute URLs, traversal, and wrong user prefix', () => {
  const valid = 'user-1/house-2/scan-3.jpg';
  assert.equal(isValidSnapshotPath(valid), true);
  assert.equal(isValidSnapshotPath(valid, 'user-1'), true);
  assert.equal(isValidSnapshotPath(valid, 'user-9'), false);
  assert.equal(isValidSnapshotPath('data:image/jpeg;base64,/9j/4AAQ'), false);
  assert.equal(isValidSnapshotPath('https://cdn.example.com/a.jpg'), false);
  assert.equal(isValidSnapshotPath('user-1/../other/scan.jpg'), false);
  assert.equal(isValidSnapshotPath('/user-1/house-2/scan-3.jpg'), false);
  assert.equal(isValidSnapshotPath('user-1/house-2/scan-3.gif'), false);
  assert.equal(isValidSnapshotPath('user-1/only-two.jpg'), false);
});

test('uploadSnapshotToStorage uploads JPEG Blob under user prefix and rejects invalid MIME or oversize blob', async () => {
  const { client, calls } = makeMockStorageClient();
  const jpegBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

  const uploaded = await uploadSnapshotToStorage(client, {
    userId: 'u_abc',
    houseId: 'h_1',
    scanId: 's_1',
    blob: jpegBlob,
  });
  assert.equal(uploaded.imagePath, 'u_abc/h_1/s_1.jpg');
  assert.deepEqual(calls[0], { method: 'from', args: [COOP_SNAPSHOTS_BUCKET] });

  const badMime = new Blob(['<svg/>'], { type: 'image/svg+xml' });
  await assert.rejects(
    () =>
      uploadSnapshotToStorage(client, {
        userId: 'u_abc',
        houseId: 'h_1',
        scanId: 's_2',
        blob: badMime,
      }),
    /Unsupported snapshot MIME/i
  );

  const huge = new Blob([new Uint8Array(MAX_SNAPSHOT_BYTES + 1)], { type: 'image/jpeg' });
  await assert.rejects(
    () =>
      uploadSnapshotToStorage(client, {
        userId: 'u_abc',
        houseId: 'h_1',
        scanId: 's_3',
        blob: huge,
      }),
    /2 MB/i
  );
});

test('createSnapshotSignedUrl and deleteSnapshotFromStorage validate paths and call coop-snapshots bucket', async () => {
  const { client, calls } = makeMockStorageClient();
  const url = await createSnapshotSignedUrl(client, 'u_abc/h_1/s_1.jpg', 900);
  assert.match(url, /coop-snapshots\/u_abc\/h_1\/s_1\.jpg\?token=tok&exp=900/);

  await assert.rejects(
    () => createSnapshotSignedUrl(client, 'data:image/jpeg;base64,abc'),
    /Invalid snapshot storage path/i
  );

  await assert.rejects(
    () => deleteSnapshotFromStorage(client, 'u_other/h_1/s_1.jpg', 'u_abc'),
    /unauthorized snapshot path/i
  );

  await deleteSnapshotFromStorage(client, 'u_abc/h_1/s_1.jpg', 'u_abc');
  assert.ok(calls.some((c) => c.method === 'remove'));
});
