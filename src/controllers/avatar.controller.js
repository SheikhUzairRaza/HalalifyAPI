import { z } from 'zod';
import { asyncHandler, ApiResponse, ApiError } from '../utils/index.js';
import { User } from '../models/index.js';
import {
  createAvatarPresignedPostService,
  confirmAvatarUploadService,
  removeUserAvatarService,
} from '../services/avatar.service.js';

const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must be 100 characters or fewer'),
});

const presignSchema = z.object({
  content_type: z
    .enum(['image/webp', 'image/jpeg', 'image/png'])
    .default('image/webp'),
});

const confirmSchema = z.object({
  key: z.string().trim().min(10, 'Upload key is required').max(300, 'Upload key is too long'),
});

/**
 * @desc    Issue a 5-minute presigned S3 POST for direct browser avatar upload
 * @route   POST /api/v1/users/me/avatar/presign
 * @access  Private
 */
export const presignAvatarUpload = asyncHandler(async (req, res) => {
  const parsed = presignSchema.safeParse(req.body || {});
  if (!parsed.success) {
    throw new ApiError(
      422,
      'Invalid image content type. Allowed types: image/webp, image/jpeg, image/png.',
      parsed.error.issues
    );
  }

  const data = await createAvatarPresignedPostService(req.user.id, {
    contentType: parsed.data.content_type,
  });

  return new ApiResponse(200, data, 'Presigned avatar upload URL generated').send(res);
});

/**
 * @desc    Confirm S3 temp upload, validate & resize to 512px/128px WebP, save to profile
 * @route   POST /api/v1/users/me/avatar/confirm
 * @access  Private
 */
export const confirmAvatarUpload = asyncHandler(async (req, res) => {
  const parsed = confirmSchema.safeParse(req.body || {});
  if (!parsed.success) {
    throw new ApiError(422, 'A valid upload key is required.', parsed.error.issues);
  }

  const data = await confirmAvatarUploadService(req.user.id, {
    key: parsed.data.key,
  });

  return new ApiResponse(200, data, 'Profile photo updated successfully').send(res);
});

/**
 * @desc    Remove authenticated user's profile photo from profile and S3
 * @route   DELETE /api/v1/users/me/avatar
 * @access  Private
 */
export const removeAvatar = asyncHandler(async (req, res) => {
  const data = await removeUserAvatarService(req.user.id);
  return new ApiResponse(200, data, 'Profile photo removed successfully').send(res);
});

/**
 * @desc    Update authenticated user's editable profile fields (name)
 * @route   PATCH /api/v1/users/me
 * @access  Private
 */
export const updateCurrentUserProfile = asyncHandler(async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body || {});
  if (!parsed.success) {
    throw new ApiError(
      422,
      parsed.error.issues[0]?.message || 'Please enter a valid name.',
      parsed.error.issues
    );
  }

  const user = await User.findByPk(req.user.id);
  if (!user) {
    throw new ApiError(404, 'User account not found.');
  }

  await user.update({ name: parsed.data.name });

  return new ApiResponse(200, { user: user.toJSON() }, 'Profile updated successfully').send(res);
});

export default {
  presignAvatarUpload,
  confirmAvatarUpload,
  removeAvatar,
  updateCurrentUserProfile,
};
