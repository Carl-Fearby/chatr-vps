import { emailLayout, escapeEmailHtml } from '../services/emailLayout';
import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { sendEmail } from '../services/email';

const router = Router();

const CONTACT_TO_EMAIL = process.env.CONTACT_EMAIL || 'admin@localhost';

function getContactEmailHtml(name: string, email: string, company: string, message: string): string {
  const field = (label: string, value: string) =>
    `<p style="text-align:left;word-break:break-word"><strong style="color:#78e9ff">${label}</strong><br>${escapeEmailHtml(value).replace(/\n/g, '<br>')}</p>`;
  return emailLayout('New Contact Enquiry', [
    field('Name', name), field('Email', email), company ? field('Company', company) : '', field('Message', message),
  ].join(''), 'Sent from the Chatr website contact form');
}

/**
 * @swagger
 * /api/contact:
 *   post:
 *     summary: Submit a contact enquiry
 *     description: >
 *       Stores the submission in the database and sends a branded HTML email
 *       using the configured local email transport.
 *     tags: [Contact]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, message]
 *             properties:
 *               name:
 *                 type: string
 *                 example: Jane Doe
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *               company:
 *                 type: string
 *                 example: Acme Inc
 *               message:
 *                 type: string
 *                 maxLength: 5000
 *                 example: I'd like to learn more about Chatr.
 *     responses:
 *       200:
 *         description: Enquiry sent successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *       400:
 *         description: Validation error (missing fields, invalid email, or message too long)
 *       500:
 *         description: Email delivery failed
 */
router.post('/contact', async (req: Request, res: Response) => {
  const { name, email, company, message } = req.body;

  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Name, email, and message are required.' });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email address.' });
  }

  if (message.length > 5000) {
    return res.status(400).json({ error: 'Message too long (max 5000 characters).' });
  }

  try {
    await prisma.contactSubmission.create({
      data: { name, email, company: company || null, message },
    });
  } catch (dbError) {
    console.error('⚠️ Failed to store contact submission:', dbError);
  }

  const htmlContent = getContactEmailHtml(name, email, company || '', message);
  const textContent = `New Contact Enquiry\n\nName: ${name}\nEmail: ${email}${company ? `\nCompany: ${company}` : ''}\n\nMessage:\n${message}`;

  try {
    await sendEmail({
      to: CONTACT_TO_EMAIL,
      replyTo: `${name} <${email}>`,
      subject: `Chatr Enquiry from ${name}${company ? ` (${company})` : ''}`,
      text: textContent,
      html: htmlContent,
    });
    console.log(`✅ Contact form email prepared (from: ${email})`);
    return res.json({ success: true });
  } catch (error) {
    console.error('❌ Failed to send contact email:', error);
    return res.status(500).json({ error: 'Failed to send message. Please try again.' });
  }
});

export default router;
