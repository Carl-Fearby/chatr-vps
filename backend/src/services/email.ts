import 'dotenv/config';
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import { isTestMode } from '../lib/testMode';
const MAIL_FROM_ADDRESS = process.env.MAIL_FROM_ADDRESS || 'noreply@chatr-app.online';
const MAIL_FROM_NAME = process.env.MAIL_FROM_NAME || 'Chatr';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';
const EMAIL_TRANSPORT = process.env.EMAIL_TRANSPORT || (process.env.NODE_ENV === 'production' ? 'sendmail' : 'local');
const EMAIL_OUTBOX_DIR = process.env.EMAIL_OUTBOX_DIR || path.join(process.cwd(), '.local-mail');
const SENDMAIL_PATH = process.env.SENDMAIL_PATH || '/usr/sbin/sendmail';
const EMAIL_LOGO_URL = process.env.EMAIL_LOGO_URL || 'https://chatr-app.online/images/logo-horizontal.png';

export interface EmailMessage {
  to: string;
  from?: string;
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
}

function escapeHeader(value: string): string {
  return value.replace(/[\r\n]/g, ' ').trim();
}

function buildRawEmail(message: EmailMessage): string {
  const from = message.from || `${MAIL_FROM_NAME} <${MAIL_FROM_ADDRESS}>`;
  const headers = [
    `From: ${escapeHeader(from)}`,
    `To: ${escapeHeader(message.to)}`,
    ...(message.replyTo ? [`Reply-To: ${escapeHeader(message.replyTo)}`] : []),
    `Subject: ${escapeHeader(message.subject)}`,
    'MIME-Version: 1.0',
  ];

  if (!message.html) {
    return `${headers.join('\r\n')}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${message.text}\r\n`;
  }

  const boundary = `chatr-${randomUUID()}`;
  return [
    ...headers,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    message.text,
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    message.html,
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

async function sendViaSendmail(rawEmail: string, envelopeFrom: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(SENDMAIL_PATH, ['-t', '-i', '-f', envelopeFrom]);
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `sendmail exited with code ${code}`)));
    child.stdin.end(rawEmail);
  });
}

export async function sendEmail(message: EmailMessage, envelopeFrom = MAIL_FROM_ADDRESS): Promise<boolean> {
  if (checkTestMode()) {
    console.log(`📧 [Email] Test mode — suppressed email to ${message.to}`);
    return true;
  }

  const rawEmail = buildRawEmail(message);

  if (EMAIL_TRANSPORT === 'local') {
    await mkdir(EMAIL_OUTBOX_DIR, { recursive: true });
    const filename = `${Date.now()}-${randomUUID()}.eml`;
    await writeFile(path.join(EMAIL_OUTBOX_DIR, filename), rawEmail, 'utf8');
    console.log(`📧 [Email] Stored locally: ${path.join(EMAIL_OUTBOX_DIR, filename)}`);
    return true;
  }

  if (EMAIL_TRANSPORT === 'sendmail') {
    await sendViaSendmail(rawEmail, envelopeFrom);
    console.log(`✅ Email sent via local sendmail to ${message.to}`);
    return true;
  }

  throw new Error(`Unsupported EMAIL_TRANSPORT: ${EMAIL_TRANSPORT}`);
}

export function getVerificationEmailHtml(code: string, userId: string): string {
  const verificationLink = `${FRONTEND_URL}/verify?code=${code}&userId=${userId}`;

  return `
<!DOCTYPE html>
<html>
<head>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      max-width: 600px;
      margin: 0 auto;
      padding: 12px;
    }
    .container {
      background: #ffffff;
      border-radius: 10px;
      padding: 20px;
      text-align: center;
      border: 1px solid #e2e8f0;
    }
    .content {
      background: linear-gradient(135deg, #06152d 0%, #123c6b 55%, #06204a 100%);
      color: #ffffff;
      border-radius: 8px;
      padding: 16px;
      margin-top: 8px;
    }
    .logo {
      margin-bottom: 12px;
    }
    .code-box {
      background: #06152d;
      border: 2px solid #ffffff;
      border-radius: 8px;
      padding: 8px 12px;
      margin: 12px 0;
      font-size: 26px;
      font-weight: bold;
      letter-spacing: 4px;
      color: #38f0e4;
      white-space: nowrap;
    }
    .button {
      display: inline-block;
      background: #18b6ff;
      color: #041225;
      padding: 12px 30px;
      border-radius: 6px;
      text-decoration: none;
      margin: 20px 0;
      font-weight: 600;
    }
    .footer {
      margin-top: 30px;
      color: #b6d0ef;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="content">
      <div class="logo">
        <img src="${EMAIL_LOGO_URL}" alt="${MAIL_FROM_NAME}" style="display: block; margin: 0 auto; max-width: 240px; height: auto;">
      </div>
      <h1>Welcome to ${MAIL_FROM_NAME}!</h1>
      <p>Thank you for registering. To complete your registration, please verify your email address using the code below:</p>
      
      <div class="code-box">${code}</div>
      
      <p>Or click the button below to verify automatically:</p>
      
      <a href="${verificationLink}" class="button">Verify Email</a>
      
      <div class="footer">
        <p>This code will expire in 15 minutes.</p>
        <p>If you didn't create an account, please ignore this email.</p>
      </div>
    </div>
  </div>
</body>
</html>
  `.trim();
}

export function getLoginVerificationEmailHtml(code: string, username: string): string {
  return `
<!DOCTYPE html>
<html>
<head>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      max-width: 600px;
      margin: 0 auto;
      padding: 12px;
    }
    .container {
      background: #ffffff;
      border-radius: 10px;
      padding: 20px;
      text-align: center;
      border: 1px solid #e2e8f0;
    }
    .content {
      background: linear-gradient(135deg, #06152d 0%, #123c6b 55%, #06204a 100%);
      color: #ffffff;
      border-radius: 8px;
      padding: 16px;
      margin-top: 8px;
    }
    .logo {
      margin-bottom: 12px;
    }
    .code-box {
      background: #06152d;
      border: 2px solid #ffffff;
      border-radius: 8px;
      padding: 8px 12px;
      margin: 12px 0;
      font-size: 26px;
      font-weight: bold;
      letter-spacing: 4px;
      color: #38f0e4;
      white-space: nowrap;
    }
    .warning {
      background: rgba(255, 255, 255, 0.15);
      border-left: 4px solid #ffffff;
      padding: 12px;
      margin: 20px 0;
      text-align: left;
      color: #ffffff;
    }
    .footer {
      margin-top: 30px;
      color: #b6d0ef;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="content">
      <div class="logo">
        <img src="${EMAIL_LOGO_URL}" alt="${MAIL_FROM_NAME}" style="display: block; margin: 0 auto; max-width: 240px; height: auto;">
      </div>
      <h1>Login Verification</h1>
      <p>Hello ${username},</p>
      <p>We received a login attempt for your account. Please use the code below to complete your login:</p>
      
      <div class="code-box">${code}</div>
      
      <div class="warning">
        <strong>⚠️ Security Notice:</strong><br>
        If you didn't attempt to log in, please secure your account immediately.
      </div>
      
      <div class="footer">
        <p>This code will expire in 15 minutes.</p>
        <p>Login requested from your device. If this wasn't you, please change your password immediately.</p>
      </div>
    </div>
  </div>
</body>
</html>
  `.trim();
}

export function getPasswordResetEmailHtml(code: string, username: string, email: string): string {
  const resetLink = `${FRONTEND_URL}/reset-password?code=${code}&email=${encodeURIComponent(email)}`;

  return `
<!DOCTYPE html>
<html>
<head>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      max-width: 600px;
      margin: 0 auto;
      padding: 12px;
    }
    .container {
      background: #ffffff;
      border-radius: 10px;
      padding: 20px;
      text-align: center;
      border: 1px solid #e2e8f0;
    }
    .content {
      background: linear-gradient(135deg, #06152d 0%, #123c6b 55%, #06204a 100%);
      color: #ffffff;
      border-radius: 8px;
      padding: 16px;
      margin-top: 8px;
    }
    .logo {
      margin-bottom: 12px;
    }
    .button {
      display: inline-block;
      background: #ffffff;
      color: #38f0e4;
      padding: 12px 30px;
      border-radius: 6px;
      text-decoration: none;
      margin: 20px 0;
      font-weight: 600;
    }
    .warning {
      background: rgba(255, 255, 255, 0.15);
      border-left: 4px solid #ffffff;
      padding: 12px;
      margin: 20px 0;
      text-align: left;
      color: #ffffff;
    }
    .footer {
      margin-top: 30px;
      color: #b6d0ef;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="content">
      <div class="logo">
        <img src="${EMAIL_LOGO_URL}" alt="${MAIL_FROM_NAME}" style="display: block; margin: 0 auto; max-width: 240px; height: auto;">
      </div>
      <h1>Password Reset Request</h1>
      <p>Hello ${username},</p>
      <p>We received a request to reset your password. Use the button below to continue:</p>

      <a href="${resetLink}" class="button">Reset Password</a>

      <div class="warning">
        <strong>⚠️ Security Notice:</strong><br>
        If you didn't request a password reset, please ignore this email. Your password will remain unchanged.
      </div>

      <div class="footer">
        <p>This link will expire in 15 minutes.</p>
        <p>If the button doesn't work, copy and paste this URL into your browser:</p>
        <p>${resetLink}</p>
      </div>
    </div>
  </div>
</body>
</html>
  `.trim();
}

function checkTestMode() { return isTestMode(); }

export async function sendVerificationEmail(
  email: string,
  code: string,
  userId: string
): Promise<boolean> {
  if (checkTestMode()) { console.log(`📧 [Email] Test mode — suppressed email to ${email}`); return true; }
  const verificationLink = `${FRONTEND_URL}/verify?code=${code}&userId=${userId}`;

  const htmlContent = getVerificationEmailHtml(code, userId);

  const textContent = `
Welcome to ${MAIL_FROM_NAME}!

Thank you for registering. To complete your registration, please verify your email address using the code below:

Your verification code: ${code}

Or visit this link: ${verificationLink}

This code will expire in 15 minutes.

If you didn't create an account, please ignore this email.
  `.trim();

  try {
    await sendEmail({
      to: email,
      subject: `Verify your ${MAIL_FROM_NAME} account`,
      text: textContent,
      html: htmlContent,
    });
    console.log(`✅ Verification email prepared for ${email}`);
    return true;
  } catch (error) {
    console.error('❌ Failed to prepare verification email:', error);
    console.log(`📧 [EMAIL] Verification code for ${email}: ${code}`);
    console.log(`📧 [EMAIL] Verification link: ${verificationLink}`);
    return false;
  }
}

/**
 * Send login verification code (2FA via email)
 */
export async function sendLoginVerificationEmail(
  email: string,
  code: string,
  username: string
): Promise<boolean> {
  if (checkTestMode()) { console.log(`📧 [Email] Test mode — suppressed login email to ${email}`); return true; }
  const htmlContent = getLoginVerificationEmailHtml(code, username);

  const textContent = `
Login Verification

Hello ${username},

We received a login attempt for your account. Please use the code below to complete your login:

Your verification code: ${code}

⚠️ Security Notice: If you didn't attempt to log in, please secure your account immediately.

This code will expire in 15 minutes.

Login requested from your device. If this wasn't you, please change your password immediately.
  `.trim();

  try {
    await sendEmail({
      to: email,
      subject: `${MAIL_FROM_NAME} Login Verification Code`,
      text: textContent,
      html: htmlContent,
    });
    console.log(`✅ Login verification email prepared for ${email}`);
    return true;
  } catch (error) {
    console.error('❌ Failed to prepare login verification email:', error);
    console.log(`📧 [EMAIL] Login verification code for ${email}: ${code}`);
    return false;
  }
}

/**
 * Send password reset email
 */
export async function sendPasswordResetEmail(
  email: string,
  resetCode: string,
  username: string
): Promise<boolean> {
  if (checkTestMode()) { console.log(`📧 [Email] Test mode — suppressed reset email to ${email}`); return true; }
  const htmlContent = getPasswordResetEmailHtml(resetCode, username, email);

  const textContent = `
Password Reset Request

Hello ${username},

We received a request to reset your password. Use the link below to reset your password:

${FRONTEND_URL}/reset-password?code=${resetCode}&email=${encodeURIComponent(email)}

⚠️ Security Notice: If you didn't request a password reset, please ignore this email. Your password will remain unchanged.

This link will expire in 15 minutes.

For security reasons, never share this link with anyone.
  `.trim();

  try {
    await sendEmail({
      to: email,
      subject: `Reset your ${MAIL_FROM_NAME} password`,
      text: textContent,
      html: htmlContent,
    });
    console.log(`✅ Password reset email prepared for ${email}`);
    return true;
  } catch (error) {
    console.error('❌ Failed to prepare password reset email:', error);
    console.log(`📧 [EMAIL] Password reset code for ${email}: ${resetCode}`);
    return false;
  }
}

