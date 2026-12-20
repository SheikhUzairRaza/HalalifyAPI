import { Router } from 'express';
import {
  presignAvatarUpload,
  confirmAvatarUpload,
  removeAvatar,
  updateCurrentUserProfile,
} from '../controllers/avatar.controller.js';
import { protect } from '../middlewares/auth.middleware.js';
import { createUserRateLimiter } from '../middlewares/rateLimit.middleware.js';

const router = Router();

// Per-user rate limits to prevent abuse of presigned uploads & image processing
const avatarPresignLimiter = createUserRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'avatar-presign',
  message: 'Too many photo upload attempts. Please try again in a few minutes.',
});

const avatarConfirmLimiter = createUserRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'avatar-confirm',
  message: 'Too many photo updates. Please try again in a few minutes.',
});

/**
 * @openapi
 * /api/v1/users/me/avatar/presign:
 *   post:
 *     summary: Request a 5-minute presigned S3 POST for uploading a profile photo
 *     tags:
 *       - User Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               content_type:
 *                 type: string
 *                 enum: [image/webp, image/jpeg, image/png]
 *                 default: image/webp
 *     responses:
 *       200:
 *         description: Presigned POST fields generated (valid 5 minutes, max 5 MB)
 *       401:
 *         description: Unauthorized
 *       422:
 *         description: Unsupported content type
 *       429:
 *         description: Rate limit exceeded
 */
router.post('/me/avatar/presign', protect, avatarPresignLimiter, presignAvatarUpload);

/**
 * @openapi
 * /api/v1/users/me/avatar/confirm:
 *   post:
 *     summary: Verify temporary S3 upload, resize to 512px & 128px WebP (stripping EXIF), and save to profile
 *     tags:
 *       - User Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - key
 *             properties:
 *               key:
 *                 type: string
 *                 example: tmp/avatars/f47ac10b-58cc-4372-a567-0e02b2c3d479/8d4e1f9a-1234-4abc-9def-1234567890ab.webp
 *     responses:
 *       200:
 *         description: Profile photo updated successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Upload key does not belong to this user
 *       404:
 *         description: Temporary upload not found or expired
 *       422:
 *         description: Invalid image or size limit exceeded
 *       429:
 *         description: Rate limit exceeded
 */
router.post('/me/avatar/confirm', protect, avatarConfirmLimiter, confirmAvatarUpload);

/**
 * @openapi
 * /api/v1/users/me/avatar:
 *   delete:
 *     summary: Remove the authenticated user's profile photo from profile and S3
 *     tags:
 *       - User Profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile photo removed
 *       401:
 *         description: Unauthorized
 */
/**
 * @openapi
 * /api/v1/users/me:
 *   patch:
 *     summary: Update the authenticated user's display name
 *     tags:
 *       - User Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *             properties:
 *               name:
 *                 type: string
 *                 minLength: 2
 *                 maxLength: 100
 *                 example: Uzair Raza
 *     responses:
 *       200:
 *         description: Profile updated successfully
 *       401:
 *         description: Unauthorized
 *       422:
 *         description: Invalid name
 */
router.patch('/me', protect, updateCurrentUserProfile);

router.delete('/me/avatar', protect, removeAvatar);

export default router;
