import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  createAvatarPresignedPostService,
  confirmAvatarUploadService,
  removeUserAvatarService,
  isValidTempKeyForUser,
  processAvatarVariants,
} from '../src/services/avatar.service.js';
import { createUserRateLimiter } from '../src/middlewares/rateLimit.middleware.js';

const MOCK_S3_CONFIG = {
  region: 'ap-south-1',
  bucket: 'halalify-test-bucket',
  cdnBaseUrl: 'https://cdn.halalify.test',
  presignTtlSeconds: 300,
  maxUploadBytes: 5 * 1024 * 1024,
};

const USER_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_USER_ID = '99999999-8888-4777-8666-555555555555';

test('isValidTempKeyForUser enforces strict per-user prefix and blocks traversal', () => {
  const validKey = `tmp/avatars/${USER_ID}/a1b2c3d4-e5f6-4789-8012-abcdef123456.webp`;
  assert.equal(isValidTempKeyForUser(USER_ID, validKey), true);
  assert.equal(isValidTempKeyForUser(OTHER_USER_ID, validKey), false);
  assert.equal(isValidTempKeyForUser(USER_ID, `tmp/avatars/${USER_ID}/../${OTHER_USER_ID}/x.webp`), false);
  assert.equal(isValidTempKeyForUser(USER_ID, `avatars/${USER_ID}/abc.webp`), false);
  assert.equal(isValidTempKeyForUser(USER_ID, `tmp/avatars/${USER_ID}/shell.svg`), false);
});

test('createAvatarPresignedPostService returns 5-min presigned POST with image/* and 5MB constraints', async () => {
  let capturedParams = null;
  const mockPresignFn = async (_client, params) => {
    capturedParams = params;
    return {
      url: 'https://halalify-test-bucket.s3.ap-south-1.amazonaws.com',
      fields: { key: params.Key, policy: 'mock-policy', 'Content-Type': 'image/webp' },
    };
  };

  const result = await createAvatarPresignedPostService(
    USER_ID,
    { contentType: 'image/webp' },
    {
      s3Config: MOCK_S3_CONFIG,
      s3Client: {},
      createPresignedPostFn: mockPresignFn,
    }
  );

  assert.equal(result.expires_in_seconds, 300);
  assert.equal(result.max_file_size_bytes, 5 * 1024 * 1024);
  assert.equal(isValidTempKeyForUser(USER_ID, result.key), true);
  assert.equal(capturedParams.Expires, 300);
  assert.deepEqual(capturedParams.Conditions[0], ['content-length-range', 1, 5 * 1024 * 1024]);
  assert.deepEqual(capturedParams.Conditions[1], ['starts-with', '$Content-Type', 'image/']);
  assert.deepEqual(capturedParams.Conditions[2], ['eq', '$key', result.key]);
});

test('processAvatarVariants resizes to 512x512 & 128x128 WebP and strips EXIF metadata', async () => {
  // Create a real JPEG with EXIF metadata (camera/copyright) to verify sharp strips it completely
  const inputWithExif = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 12, g: 93, b: 68 } },
  })
    .withExif({
      IFD0: {
        Make: 'TestPhone',
        Model: 'SecretLocationCam',
      },
    })
    .jpeg({ quality: 90 })
    .toBuffer();

  const inputMeta = await sharp(inputWithExif).metadata();
  assert.ok(inputMeta.exif, 'Input fixture should contain EXIF metadata');

  const { full512Buffer, thumb128Buffer } = await processAvatarVariants(inputWithExif);

  const meta512 = await sharp(full512Buffer).metadata();
  const meta128 = await sharp(thumb128Buffer).metadata();

  assert.equal(meta512.format, 'webp');
  assert.equal(meta512.width, 512);
  assert.equal(meta512.height, 512);
  assert.equal(meta512.exif, undefined, 'EXIF metadata must be stripped from 512px WebP');

  assert.equal(meta128.format, 'webp');
  assert.equal(meta128.width, 128);
  assert.equal(meta128.height, 128);
  assert.equal(meta128.exif, undefined, 'EXIF metadata must be stripped from 128px WebP');
});

test('processAvatarVariants rejects spoofed non-image payloads (e.g. HTML/JS disguised as image)', async () => {
  const fakeBuffer = Buffer.from('<svg><script>alert(1)</script></svg>');
  await assert.rejects(
    () => processAvatarVariants(fakeBuffer),
    (err) => err.statusCode === 422
  );
});

test('confirmAvatarUploadService rejects another user key with 403', async () => {
  const otherKey = `tmp/avatars/${OTHER_USER_ID}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.webp`;
  await assert.rejects(
    () =>
      confirmAvatarUploadService(
        USER_ID,
        { key: otherKey },
        { s3Config: MOCK_S3_CONFIG, s3Client: {} }
      ),
    (err) => err.statusCode === 403
  );
});

test('confirmAvatarUploadService uploads 512px & 128px with new filename, updates user, and deletes temp + old photos', async () => {
  const realPng = await sharp({
    create: { width: 512, height: 512, channels: 4, background: { r: 20, g: 120, b: 85, alpha: 1 } },
  })
    .png()
    .toBuffer();

  const tempKey = `tmp/avatars/${USER_ID}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png`;
  const oldFullKey = `avatars/${USER_ID}/old-512.webp`;
  const oldThumbKey = `avatars/${USER_ID}/old-128.webp`;

  const uploadedPuts = [];
  const deletedBatches = [];

  const mockS3Client = {
    send: async (cmd) => {
      const name = cmd.constructor.name;
      if (name === 'GetObjectCommand') {
        return { ContentLength: realPng.length, Body: realPng };
      }
      if (name === 'PutObjectCommand') {
        uploadedPuts.push(cmd.input);
        return {};
      }
      if (name === 'DeleteObjectsCommand') {
        deletedBatches.push(cmd.input.Delete.Objects.map((o) => o.Key));
        return {};
      }
      throw new Error(`Unexpected S3 command: ${name}`);
    },
  };

  let savedUpdate = null;
  const mockUserInstance = {
    id: USER_ID,
    name: 'Uzair',
    email: 'uzair@example.com',
    avatar_key: oldFullKey,
    avatar_thumb_key: oldThumbKey,
    update: async (patch) => {
      savedUpdate = patch;
      Object.assign(mockUserInstance, patch);
    },
    toJSON() {
      return {
        id: this.id,
        name: this.name,
        email: this.email,
        avatar_url: this.avatar_url,
        avatar_thumb_url: this.avatar_thumb_url,
      };
    },
  };

  const result = await confirmAvatarUploadService(
    USER_ID,
    { key: tempKey },
    {
      s3Config: MOCK_S3_CONFIG,
      s3Client: mockS3Client,
      UserModel: { findByPk: async () => mockUserInstance },
      awaitCleanup: true,
    }
  );

  // Uploaded both 512px and 128px with immutable cache headers
  assert.equal(uploadedPuts.length, 2);
  assert.ok(uploadedPuts.some((p) => p.Key.endsWith('-512.webp')));
  assert.ok(uploadedPuts.some((p) => p.Key.endsWith('-128.webp')));
  for (const put of uploadedPuts) {
    assert.equal(put.ContentType, 'image/webp');
    assert.equal(put.CacheControl, 'public, max-age=31536000, immutable');
    assert.notEqual(put.Key, oldFullKey);
    assert.notEqual(put.Key, oldThumbKey);
  }

  // Saved CDN URLs to user record
  assert.ok(savedUpdate.avatar_url.startsWith('https://cdn.halalify.test/avatars/'));
  assert.ok(savedUpdate.avatar_thumb_url.startsWith('https://cdn.halalify.test/avatars/'));
  assert.equal(result.avatar_url, savedUpdate.avatar_url);
  assert.equal(result.avatar_thumb_url, savedUpdate.avatar_thumb_url);

  // Deleted temp upload AND old 512px & 128px avatar keys
  const allDeleted = deletedBatches.flat();
  assert.ok(allDeleted.includes(tempKey));
  assert.ok(allDeleted.includes(oldFullKey));
  assert.ok(allDeleted.includes(oldThumbKey));
});

test('removeUserAvatarService clears DB fields and deletes both S3 avatar sizes', async () => {
  const deletedKeys = [];
  const mockS3Client = {
    send: async (cmd) => {
      if (cmd.constructor.name === 'DeleteObjectsCommand') {
        deletedKeys.push(...cmd.input.Delete.Objects.map((o) => o.Key));
      }
      return {};
    },
  };

  const mockUser = {
    id: USER_ID,
    avatar_url: 'https://cdn.halalify.test/avatars/x-512.webp',
    avatar_thumb_url: 'https://cdn.halalify.test/avatars/x-128.webp',
    avatar_key: `avatars/${USER_ID}/x-512.webp`,
    avatar_thumb_key: `avatars/${USER_ID}/x-128.webp`,
    update: async (patch) => Object.assign(mockUser, patch),
    toJSON() {
      return { id: this.id, avatar_url: this.avatar_url, avatar_thumb_url: this.avatar_thumb_url };
    },
  };

  const result = await removeUserAvatarService(USER_ID, {
    s3Config: MOCK_S3_CONFIG,
    s3Client: mockS3Client,
    UserModel: { findByPk: async () => mockUser },
    awaitCleanup: true,
  });

  assert.equal(result.removed, true);
  assert.equal(mockUser.avatar_url, null);
  assert.equal(mockUser.avatar_thumb_url, null);
  assert.equal(mockUser.avatar_key, null);
  assert.equal(mockUser.avatar_thumb_key, null);
  assert.deepEqual(deletedKeys.sort(), [
    `avatars/${USER_ID}/x-128.webp`,
    `avatars/${USER_ID}/x-512.webp`,
  ]);
});

test('createUserRateLimiter blocks requests beyond per-user limit with 429', () => {
  const limiter = createUserRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'test' });
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; } };
  const req = { user: { id: USER_ID } };

  const errors = [];
  const next = (err) => { if (err) errors.push(err); };

  limiter(req, res, next);
  limiter(req, res, next);
  limiter(req, res, next); // 3rd should fail with 429

  assert.equal(errors.length, 1);
  assert.equal(errors[0].statusCode, 429);
  assert.ok(Number(headers['Retry-After']) >= 1);
});
