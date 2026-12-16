jest.mock('../lib/testMode', () => ({
  isTestMode: jest.fn(() => false),
}));

import {
  getVerificationEmailHtml,
  getLoginVerificationEmailHtml,
  getPasswordResetEmailHtml,
  sendVerificationEmail,
  sendLoginVerificationEmail,
  sendPasswordResetEmail,
} from '../services/email';

describe('Email Service', () => {
  it('renders verification email content', () => {
    const html = getVerificationEmailHtml('123456', 'user-id-1');
    expect(html).toContain('123456');
    expect(html).toContain('verify?code=123456&amp;userId=user-id-1');
    expect(html).toContain('15 minutes');
  });

  it('renders login email content', () => {
    const html = getLoginVerificationEmailHtml('654321', '@testuser');
    expect(html).toContain('654321');
    expect(html).toContain('@testuser');
    expect(html).toContain('Security Notice');
  });

  it('renders password reset content', () => {
    const html = getPasswordResetEmailHtml('RESET1', '@admin', 'admin@test.com');
    expect(html).toContain('RESET1');
    expect(html).toContain('admin%40test.com');
    expect(html).toContain('Reset Password');
  });

  it('writes OTP emails to the local outbox', async () => {
    await expect(sendVerificationEmail('test@test.com', '123456', 'uid-1')).resolves.toBe(true);
    await expect(sendLoginVerificationEmail('test@test.com', '654321', '@user')).resolves.toBe(true);
    await expect(sendPasswordResetEmail('test@test.com', 'RESET1', '@user')).resolves.toBe(true);
  });

  it('returns true without writing in test mode', async () => {
    const testMode = require('../lib/testMode');
    (testMode.isTestMode as jest.Mock).mockReturnValueOnce(true);
    await expect(sendLoginVerificationEmail('test@test.com', '654321', '@user')).resolves.toBe(true);
  });
});

it('uses the configured sender for bounces even with a visitor Reply-To', async () => {
  const { EventEmitter } = require('events');
  const events = new EventEmitter();
  const child = Object.assign(events, {
    stderr: new EventEmitter(),
    stdin: { end: jest.fn(() => events.emit('close', 0)) },
  });
  const spawn = jest.spyOn(require('child_process'), 'spawn').mockReturnValue(child);
  const original = process.env;
  try {
    process.env = { ...original, EMAIL_TRANSPORT: 'sendmail', MAIL_FROM_NAME: 'Chatr', MAIL_FROM_ADDRESS: 'site@example.org' };
    await jest.isolateModulesAsync(async () => {
      const { sendEmail } = require('../services/email');
      await sendEmail({ to: 'admin@example.org', replyTo: 'visitor@example.net', subject: 'Test', text: 'Hello' });
    });
    expect(spawn).toHaveBeenCalledWith(expect.any(String), ['-t', '-i', '-f', 'site@example.org']);
    expect(child.stdin.end).toHaveBeenCalledWith(expect.stringContaining('From: Chatr <site@example.org>'));
  } finally {
    process.env = original;
    spawn.mockRestore();
  }
});

it.each([
  getVerificationEmailHtml('123456', 'test'),
  getLoginVerificationEmailHtml('123456', '@test'),
  getPasswordResetEmailHtml('123456', '@test', 'test@example.org'),
])('keeps dark email colours without embedded CSS (template %#)', (html) => {
  expect(html).toContain('name="color-scheme" content="dark"');
  const inline = html.replace(/<style>[\s\S]*?<\/style>/g, '');
  for (const color of ['#06152d', '#0c2445']) {
    expect(inline).toContain(`bgcolor="${color}"`);
    expect(inline).toContain(`background-color:${color}`);
  }
  expect(inline).toContain('color:#f1f6ff');
  expect(inline).not.toMatch(/background[^;]*#fff/i);
});
