import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter = null;

/**
 * Get or initialize Nodemailer transporter instance
 */
export const getMailTransporter = () => {
  if (transporter) {
    return transporter;
  }

  const { host, port, user, pass } = env.mail;

  if (user && pass) {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465, // true for 465, false for 587 / other ports
      auth: {
        user,
        pass,
      },
    });
  } else {
    // Fallback development mode: JSON transport (logs to console safely)
    transporter = nodemailer.createTransport({
      jsonTransport: true,
    });
  }

  return transporter;
};

/**
 * Send password reset email matching Cloudflare style
 * @param {string} to - Recipient email
 * @param {string} otp - Verification code / OTP
 * @param {string} [name='User'] - User's name
 */
export const sendPasswordResetEmail = async (to, otp, name = 'User') => {
  const mailTransporter = getMailTransporter();

  const plainText = `A password reset was requested for your Halalify account

You requested to reset the password for your account (${to}). Enter this code directly on the password reset page:

${otp}

This code will expire in 15 minutes. If your code has expired, you can request a new one.

If you did not request this, you can safely ignore this email. Your password will not be changed.

Why am I receiving this email?
A password reset was requested for the account associated with ${to}.`;

  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f9fafb; color: #111827;">
      <div style="max-width: 580px; margin: 0 auto; background: #ffffff; padding: 36px 32px; border-radius: 8px; border: 1px solid #e5e7eb; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
        
        <h2 style="font-size: 20px; font-weight: 600; color: #111827; margin-top: 0; margin-bottom: 20px; line-height: 1.4;">
          A password reset was requested for your Halalify account
        </h2>
        
        <p style="font-size: 15px; line-height: 1.6; color: #374151; margin-bottom: 20px;">
          You requested to reset the password for your account (<a href="mailto:${to}" style="color: #059669; text-decoration: none;">${to}</a>). Enter this code directly on the password reset page:
        </p>

        <div style="background-color: #f3f4f6; border-radius: 6px; padding: 18px 24px; text-align: center; margin: 28px 0; border: 1px solid #e5e7eb;">
          <span style="font-family: 'Courier New', Courier, monospace; font-size: 28px; font-weight: 700; letter-spacing: 4px; color: #065f46; word-break: break-all;">
            ${otp}
          </span>
        </div>

        <p style="font-size: 14px; line-height: 1.6; color: #4b5563; margin-bottom: 16px;">
          This code will expire in <strong>15 minutes</strong>. If your code has expired, you can request a new one on the password reset page.
        </p>

        <p style="font-size: 14px; line-height: 1.6; color: #4b5563; margin-bottom: 28px;">
          If you did not request this, you can safely ignore this email. Your password will not be changed.
        </p>

        <div style="border-top: 1px solid #e5e7eb; padding-top: 20px; margin-top: 24px;">
          <p style="font-size: 13px; font-weight: 600; color: #6b7280; margin-bottom: 6px;">
            Why am I receiving this email?
          </p>
          <p style="font-size: 13px; line-height: 1.5; color: #9ca3af; margin: 0;">
            A password reset was requested for the account associated with <a href="mailto:${to}" style="color: #6b7280; text-decoration: underline;">${to}</a>.
          </p>
        </div>

      </div>
    </body>
    </html>
  `;

  const mailOptions = {
    from: env.mail.from,
    to,
    subject: 'A password reset was requested for your Halalify account',
    text: plainText,
    html: htmlContent,
  };

  try {
    const info = await mailTransporter.sendMail(mailOptions);
    console.log(`[EMAIL] Password reset code sent to ${to} (MessageId: ${info.messageId || 'development-json'})`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`[EMAIL ERROR] Failed to send email to ${to}:`, error.message);
    return { success: false, error: error.message };
  }
};

/**
 * Send signup verification OTP email
 * @param {string} to - Recipient email
 * @param {string} otp - 6-digit OTP code
 * @param {string} [name='User'] - User's name
 */
export const sendVerificationEmail = async (to, otp, name = 'User') => {
  const mailTransporter = getMailTransporter();

  const plainText = `Welcome to Halalify! Verify your email address

You recently registered an account on Halalify with (${to}). Enter this verification code to activate your account:

${otp}

This code will expire in 15 minutes.

If you did not create an account on Halalify, please disregard this email.`;

  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f9fafb; color: #111827;">
      <div style="max-width: 580px; margin: 0 auto; background: #ffffff; padding: 36px 32px; border-radius: 8px; border: 1px solid #e5e7eb; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
        
        <h2 style="font-size: 20px; font-weight: 600; color: #111827; margin-top: 0; margin-bottom: 20px; line-height: 1.4;">
          Verify your email address for Halalify
        </h2>
        
        <p style="font-size: 15px; line-height: 1.6; color: #374151; margin-bottom: 20px;">
          Assalamu Alaikum <strong>${name}</strong>,<br><br>
          Thank you for signing up for Halalify. Enter this 6-digit verification code to verify your email address:
        </p>

        <div style="background-color: #ecfdf5; border-radius: 6px; padding: 18px 24px; text-align: center; margin: 28px 0; border: 1px solid #a7f3d0;">
          <span style="font-family: 'Courier New', Courier, monospace; font-size: 28px; font-weight: 700; letter-spacing: 4px; color: #047857; word-break: break-all;">
            ${otp}
          </span>
        </div>

        <p style="font-size: 14px; line-height: 1.6; color: #4b5563; margin-bottom: 16px;">
          This code will expire in <strong>15 minutes</strong>.
        </p>

        <p style="font-size: 14px; line-height: 1.6; color: #4b5563; margin-bottom: 28px;">
          If you did not register for Halalify, you can safely ignore this email.
        </p>

        <div style="border-top: 1px solid #e5e7eb; padding-top: 20px; margin-top: 24px;">
          <p style="font-size: 12px; line-height: 1.5; color: #9ca3af; text-align: center; margin: 0;">
            Halalify — Shariah-Compliant AI Investment Platform
          </p>
        </div>

      </div>
    </body>
    </html>
  `;

  const mailOptions = {
    from: env.mail.from,
    to,
    subject: 'Verify your email address - Halalify',
    text: plainText,
    html: htmlContent,
  };

  try {
    const info = await mailTransporter.sendMail(mailOptions);
    console.log(`[EMAIL] Signup verification code sent to ${to} (MessageId: ${info.messageId || 'development-json'})`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`[EMAIL ERROR] Failed to send verification email to ${to}:`, error.message);
    return { success: false, error: error.message };
  }
};

/**
 * Send ONE compliance change summary email per compliance run (never one per stock).
 * Always includes a one-click unsubscribe link and factual non-advice notice.
 */
export const sendComplianceSummaryEmail = async ({
  to,
  name = 'Member',
  items = [],
  unsubscribeUrl = '',
}) => {
  if (!to || !Array.isArray(items) || !items.length) {
    return { success: false, skipped: true };
  }

  const mailTransporter = getMailTransporter();
  const count = items.length;
  const subject =
    count === 1
      ? `Compliance update: ${items[0].headline}`
      : `Compliance update: ${count} watchlist stocks changed`;

  const badgeColors = {
    failed: { bg: '#faeae8', fg: '#9e2d22', label: 'Failed' },
    warning: { bg: '#f8f0dc', fg: '#8a6418', label: 'Close to limit' },
    compliant: { bg: '#e6f4ec', fg: '#0b5d44', label: 'Compliant' },
    data_unavailable: { bg: '#eef0ed', fg: '#54635c', label: 'Data not available' },
  };

  const escapeHtml = (str) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const plainLines = items.map(
    (item) => `- ${item.headline}\n  ${item.detail_text}${item.financial_data_date ? ` (Data date: ${item.financial_data_date})` : ''}`
  );

  const plainText = `HalalifyAI Compliance Summary

Assalamu Alaikum ${name},

Here is a summary of compliance updates for stocks you follow:

${plainLines.join('\n\n')}

Not financial or religious advice.

Unsubscribe from compliance alert emails: ${unsubscribeUrl || 'Update your alert settings in HalalifyAI.'}`;

  const htmlRows = items
    .map((item) => {
      const badge = badgeColors[item.severity] || badgeColors.data_unavailable;
      return `
        <tr>
          <td style="padding: 14px 0; border-bottom: 1px solid #eceae0;">
            <span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:${badge.bg};color:${badge.fg};margin-bottom:6px;">
              ${badge.label}
            </span>
            <div style="font-size:15px;font-weight:600;color:#14332a;margin-bottom:3px;">
              ${escapeHtml(item.headline)}
            </div>
            <div style="font-size:13px;color:#586960;">
              ${escapeHtml(item.detail_text)}
            </div>
          </td>
        </tr>`;
    })
    .join('');

  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
    <body style="margin:0;padding:20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f5f3eb;color:#14332a;">
      <div style="max-width:580px;margin:0 auto;background:#ffffff;padding:30px 28px;border-radius:12px;border:1px solid #e4e1d5;">
        <h2 style="font-size:20px;font-weight:600;color:#052a22;margin:0 0 8px;">Compliance Update Summary</h2>
        <p style="font-size:14px;color:#586960;margin:0 0 18px;">
          Assalamu Alaikum ${escapeHtml(name)}, here ${count === 1 ? 'is the latest compliance change' : `are the ${count} latest compliance changes`} for stocks you follow:
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          ${htmlRows}
        </table>
        <p style="font-size:12px;color:#6c7b73;margin:20px 0 0;">
          Factual screening summary only. Not financial or religious advice.
        </p>
        <div style="border-top:1px solid #eceae0;margin-top:18px;padding-top:14px;font-size:12px;color:#7c8a82;">
          Don't want these emails?
          ${
            unsubscribeUrl
              ? `<a href="${escapeHtml(unsubscribeUrl)}" style="color:#0b5d44;text-decoration:underline;">Unsubscribe from compliance alert emails</a>.`
              : 'Turn off compliance alert emails anytime in Settings.'
          }
        </div>
      </div>
    </body>
    </html>
  `;

  try {
    const info = await mailTransporter.sendMail({
      from: env.mail.from,
      to,
      subject,
      text: plainText,
      html: htmlContent,
    });
    console.log(`[EMAIL] Compliance summary sent to ${to} (${count} changes, MessageId: ${info.messageId || 'json'})`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`[EMAIL ERROR] Failed to send compliance summary to ${to}:`, error.message);
    return { success: false, error: error.message };
  }
};

export default {
  getMailTransporter,
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendComplianceSummaryEmail,
};
