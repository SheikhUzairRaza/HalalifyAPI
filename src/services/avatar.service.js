import crypto from 'crypto';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import sharp from 'sharp';
import { env } from '../config/env.js';
import { User } from '../models/index.js';
import { ApiError } from '../utils/index.js';

export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/webp',
  'image/jpeg',
  'image/png',
]);

const MIME_TO_EXT = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif']);
const MAX_INPUT_PIXELS = 25_000_000; // Protects against decompression bombs
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const TEMP_PREFIX = 'tmp/avatars';
const FINAL_PREFIX = 'avatars';

let singletonS3Client = null;

/**
 * Returns a shared keep-alive S3Client.
 * Uses explicit credentials from `.env` if provided; otherwise automatically
 * falls back to the EC2 Instance Profile / IAM Role (recommended in production).
 */
export const getS3Client = () => {
  if (singletonS3Client) return singletonS3Client;

  const clientConfig = {
    region: env.s3.region,
  };

  if (env.s3.accessKeyId && env.s3.secretAccessKey) {
    clientConfig.credentials = {
      accessKeyId: env.s3.accessKeyId,
      secretAccessKey: env.s3.secretAccessKey,
    };
  }

  singletonS3Client = new S3Client(clientConfig);
  return singletonS3Client;
};

/**
 * Ensures required S3 + CDN config is present before issuing presigned URLs or storing photos.
 */
export const assertAvatarStorageConfigured = (s3Config = env.s3) => {
  if (!s3Config.bucket) {
    throw new ApiError(
      503,
      'Profile photo storage is not configured on the server yet (missing AWS_S3_BUCKET).',
      [],
      'AVATAR_STORAGE_NOT_CONFIGURED'
    );
  }
  if (!s3Config.cdnBaseUrl) {
    throw new ApiError(
      503,
      'Profile photo CDN is not configured on the server yet (missing CDN_BASE_URL).',
      [],
      'AVATAR_CDN_NOT_CONFIGURED'
    );
  }
};

/**
 * Builds the public CloudFront CDN URL for a stored S3 object key.
 */
export const buildCdnUrl = (key, cdnBaseUrl = env.s3.cdnBaseUrl) => {
  const cleanBase = String(cdnBaseUrl || '').replace(/\/+$/, '');
  const cleanKey = String(key || '').replace(/^\/+/, '');
  return `${cleanBase}/${cleanKey}`;
};

/**
 * Validates that a temporary upload key strictly belongs to `userId` under `tmp/avatars/<userId>/`
 * and contains no path traversal or illegal characters.
 */
export const isValidTempKeyForUser = (userId, key) => {
  if (!userId || typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) return false;
  const expectedPrefix = `${TEMP_PREFIX}/${userId}/`;
  if (!trimmed.startsWith(expectedPrefix)) return false;
  const filename = trimmed.slice(expectedPrefix.length);
  return /^[a-f0-9-]+\.(webp|jpg|jpeg|png)$/i.test(filename);
};

/**
 * Reads an S3 Body stream into a Buffer while enforcing `maxBytes` hard ceiling.
 */
export const readStreamWithLimit = async (body, maxBytes) => {
  if (!body) {
    throw new ApiError(404, 'Uploaded file could not be found in storage.');
  }

  if (Buffer.isBuffer(body)) {
    if (body.length === 0 || body.length > maxBytes) {
      throw new ApiError(422, 'Uploaded image is empty or exceeds the 5 MB size limit.');
    }
    return body;
  }

  const chunks = [];
  let total = 0;

  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new ApiError(422, 'Uploaded image exceeds the 5 MB size limit.');
    }
    chunks.push(buf);
  }

  if (total === 0) {
    throw new ApiError(422, 'Uploaded image is empty.');
  }

  return Buffer.concat(chunks, total);
};

/**
 * Validates raw image bytes via sharp (libvips), strips ALL hidden metadata (EXIF, GPS, ICC),
 * auto-orients, and generates 512x512 and 128x128 WebP variants in parallel.
 */
export const processAvatarVariants = async (inputBuffer) => {
  let metadata;
  try {
    metadata = await sharp(inputBuffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error',
    }).metadata();
  } catch {
    throw new ApiError(
      422,
      'Uploaded file is not a valid image. Please upload a WebP, JPEG, or PNG photo.',
      [],
      'INVALID_IMAGE_FILE'
    );
  }

  if (
    !metadata?.format ||
    !ALLOWED_SHARP_FORMATS.has(metadata.format) ||
    !metadata.width ||
    !metadata.height
  ) {
    throw new ApiError(
      422,
      'Unsupported image format. Please upload a WebP, JPEG, or PNG photo.',
      [],
      'UNSUPPORTED_IMAGE_FORMAT'
    );
  }

  // Note: sharp strips ALL EXIF, GPS, XMP, and IPTC metadata by default unless `.withMetadata()` is called.
  const basePipeline = sharp(inputBuffer, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: 'error',
  }).rotate();

  const [full512Buffer, thumb128Buffer] = await Promise.all([
    basePipeline
      .clone()
      .resize(512, 512, { fit: 'cover', position: 'centre', withoutEnlargement: false })
      .webp({ quality: 84, effort: 4 })
      .toBuffer(),
    basePipeline
      .clone()
      .resize(128, 128, { fit: 'cover', position: 'centre', withoutEnlargement: false })
      .webp({ quality: 80, effort: 4 })
      .toBuffer(),
  ]);

  return { full512Buffer, thumb128Buffer };
};

/**
 * Deletes an array of S3 object keys in a single batch call (best-effort, non-throwing by default).
 */
export const deleteS3KeysBestEffort = async (keys, { s3Client, bucket } = {}) => {
  const uniqueKeys = [...new Set((keys || []).filter((k) => typeof k === 'string' && k.trim()))];
  if (!uniqueKeys.length) return;

  const targetBucket = bucket || env.s3.bucket;
  if (!targetBucket) return;

  const client = s3Client || getS3Client();
  try {
    await client.send(
      new DeleteObjectsCommand({
        Bucket: targetBucket,
        Delete: {
          Objects: uniqueKeys.map((Key) => ({ Key })),
          Quiet: true,
        },
      })
    );
  } catch (err) {
    console.warn('[AVATAR] Best-effort S3 cleanup warning:', err?.message || err);
  }
};

/**
 * Step 1: Issue a 5-minute presigned S3 POST policy scoped strictly to
 * `tmp/avatars/<userId>/<randomUuid>.<ext>`, image/* content types, and <= 5 MB.
 */
export const createAvatarPresignedPostService = async (
  userId,
  { contentType = 'image/webp' } = {},
  deps = {}
) => {
  const s3Config = deps.s3Config || env.s3;
  assertAvatarStorageConfigured(s3Config);

  const normalizedType = String(contentType || 'image/webp').trim().toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedType)) {
    throw new ApiError(
      422,
      'Only WebP, JPEG, and PNG images are allowed.',
      [],
      'INVALID_IMAGE_CONTENT_TYPE'
    );
  }

  const ext = MIME_TO_EXT[normalizedType] || 'webp';
  const randomId = crypto.randomUUID();
  const key = `${TEMP_PREFIX}/${userId}/${randomId}.${ext}`;
  const expiresInSeconds = s3Config.presignTtlSeconds || 300;
  const maxBytes = s3Config.maxUploadBytes || 5 * 1024 * 1024;

  const s3Client = deps.s3Client || getS3Client();
  const presignFn = deps.createPresignedPostFn || createPresignedPost;

  const { url, fields } = await presignFn(s3Client, {
    Bucket: s3Config.bucket,
    Key: key,
    Expires: expiresInSeconds,
    Conditions: [
      ['content-length-range', 1, maxBytes],
      ['starts-with', '$Content-Type', 'image/'],
      ['eq', '$key', key],
    ],
    Fields: {
      'Content-Type': normalizedType,
    },
  });

  return {
    upload_url: url,
    fields,
    key,
    content_type: normalizedType,
    expires_in_seconds: expiresInSeconds,
    max_file_size_bytes: maxBytes,
  };
};

/**
 * Step 2: Confirm direct-to-S3 temp upload.
 * - Verifies temp key ownership (`tmp/avatars/<userId>/...`)
 * - Fetches & validates real image bytes (rejects spoofed/corrupt files)
 * - Re-encodes at 512px & 128px WebP (stripping EXIF/GPS metadata)
 * - Uploads both sizes under a brand-new random filename (cache-busting) with immutable CDN headers
 * - Atomically updates User record in MySQL
 * - Deletes the temp upload and old avatar files in the background
 */
export const confirmAvatarUploadService = async (userId, { key }, deps = {}) => {
  const s3Config = deps.s3Config || env.s3;
  assertAvatarStorageConfigured(s3Config);

  if (!isValidTempKeyForUser(userId, key)) {
    throw new ApiError(
      403,
      'This upload key does not belong to your account or is invalid.',
      [],
      'AVATAR_KEY_OWNERSHIP_MISMATCH'
    );
  }

  const UserModel = deps.UserModel || User;
  const user = await UserModel.findByPk(userId);
  if (!user) {
    throw new ApiError(404, 'User account not found.');
  }

  const s3Client = deps.s3Client || getS3Client();
  const maxBytes = s3Config.maxUploadBytes || 5 * 1024 * 1024;

  // 1. Download temporary object from S3
  let s3Object;
  try {
    s3Object = await s3Client.send(
      new GetObjectCommand({
        Bucket: s3Config.bucket,
        Key: key,
      })
    );
  } catch (err) {
    const code = err?.name || err?.Code || '';
    if (code === 'NoSuchKey' || code === 'NotFound' || err?.$metadata?.httpStatusCode === 404) {
      throw new ApiError(
        404,
        'Uploaded photo was not found. The upload link may have expired — please try again.',
        [],
        'AVATAR_TEMP_NOT_FOUND'
      );
    }
    throw new ApiError(502, 'Could not retrieve uploaded photo from storage.');
  }

  if (Number(s3Object.ContentLength) > maxBytes) {
    deleteS3KeysBestEffort([key], { s3Client, bucket: s3Config.bucket });
    throw new ApiError(422, 'Uploaded image exceeds the 5 MB size limit.');
  }

  let rawBuffer;
  try {
    rawBuffer = await readStreamWithLimit(s3Object.Body, maxBytes);
  } catch (err) {
    deleteS3KeysBestEffort([key], { s3Client, bucket: s3Config.bucket });
    throw err;
  }

  // 2. Validate real image bytes, strip EXIF/location metadata, resize to 512px & 128px WebP
  let full512Buffer;
  let thumb128Buffer;
  try {
    ({ full512Buffer, thumb128Buffer } = await processAvatarVariants(rawBuffer));
  } catch (err) {
    deleteS3KeysBestEffort([key], { s3Client, bucket: s3Config.bucket });
    throw err;
  }

  // 3. Upload both clean WebP sizes under a brand-new random filename (prevents stale CDN cache)
  const newVersionId = crypto.randomUUID();
  const fullKey = `${FINAL_PREFIX}/${userId}/${newVersionId}-512.webp`;
  const thumbKey = `${FINAL_PREFIX}/${userId}/${newVersionId}-128.webp`;

  await Promise.all([
    s3Client.send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: fullKey,
        Body: full512Buffer,
        ContentType: 'image/webp',
        CacheControl: IMMUTABLE_CACHE_CONTROL,
      })
    ),
    s3Client.send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: thumbKey,
        Body: thumb128Buffer,
        ContentType: 'image/webp',
        CacheControl: IMMUTABLE_CACHE_CONTROL,
      })
    ),
  ]);

  const previousKeys = [user.avatar_key, user.avatar_thumb_key].filter(Boolean);
  const avatarUrl = buildCdnUrl(fullKey, s3Config.cdnBaseUrl);
  const avatarThumbUrl = buildCdnUrl(thumbKey, s3Config.cdnBaseUrl);

  // 4. Save new URLs + keys to the user's profile ONLY after both S3 uploads succeeded
  try {
    await user.update({
      avatar_url: avatarUrl,
      avatar_thumb_url: avatarThumbUrl,
      avatar_key: fullKey,
      avatar_thumb_key: thumbKey,
    });
  } catch (dbErr) {
    // Roll back newly uploaded S3 objects if DB write fails
    deleteS3KeysBestEffort([fullKey, thumbKey], { s3Client, bucket: s3Config.bucket });
    throw dbErr;
  }

  // 5. Clean up temp file + old avatar pair asynchronously (non-blocking for fast response)
  const keysToClean = [key, ...previousKeys].filter(
    (k) => k && k !== fullKey && k !== thumbKey
  );
  if (deps.awaitCleanup) {
    await deleteS3KeysBestEffort(keysToClean, { s3Client, bucket: s3Config.bucket });
  } else {
    void deleteS3KeysBestEffort(keysToClean, { s3Client, bucket: s3Config.bucket });
  }

  return {
    avatar_url: avatarUrl,
    avatar_thumb_url: avatarThumbUrl,
    user: typeof user.toJSON === 'function' ? user.toJSON() : user,
  };
};

/**
 * Step 3: Remove user's profile photo from DB and delete both S3 variants.
 */
export const removeUserAvatarService = async (userId, deps = {}) => {
  const s3Config = deps.s3Config || env.s3;
  const UserModel = deps.UserModel || User;
  const user = await UserModel.findByPk(userId);
  if (!user) {
    throw new ApiError(404, 'User account not found.');
  }

  const keysToDelete = [user.avatar_key, user.avatar_thumb_key].filter(Boolean);

  await user.update({
    avatar_url: null,
    avatar_thumb_url: null,
    avatar_key: null,
    avatar_thumb_key: null,
  });

  if (keysToDelete.length) {
    const s3Client = deps.s3Client || getS3Client();
    if (deps.awaitCleanup) {
      await deleteS3KeysBestEffort(keysToDelete, { s3Client, bucket: s3Config.bucket });
    } else {
      void deleteS3KeysBestEffort(keysToDelete, { s3Client, bucket: s3Config.bucket });
    }
  }

  return {
    removed: true,
    user: typeof user.toJSON === 'function' ? user.toJSON() : user,
  };
};

/**
 * Cleanup helper called when a user account is deleted.
 */
export const cleanupAvatarOnAccountDelete = async (userRecord, deps = {}) => {
  if (!userRecord) return;
  const keys = [userRecord.avatar_key, userRecord.avatar_thumb_key].filter(Boolean);
  if (!keys.length) return;
  await deleteS3KeysBestEffort(keys, {
    s3Client: deps.s3Client,
    bucket: deps.bucket || env.s3.bucket,
  });
};

export default {
  createAvatarPresignedPostService,
  confirmAvatarUploadService,
  removeUserAvatarService,
  cleanupAvatarOnAccountDelete,
  processAvatarVariants,
  isValidTempKeyForUser,
};
