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
    expect(html).toContain('verify?code=123456&userId=user-id-1');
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
