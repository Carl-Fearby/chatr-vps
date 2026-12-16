import request from 'supertest';
import express from 'express';
import { PrismaClient } from '@/generated/prisma/client';

jest.mock('../services/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(true),
}));

const emailModule = require('../services/email');
import contactRouter from '../routes/contact';

const app = express();
app.use(express.json());
app.use('/api', contactRouter);
const prisma = new PrismaClient();

describe('Contact Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (emailModule.sendEmail as jest.Mock).mockResolvedValue(true);
    (prisma.contactSubmission.create as jest.Mock).mockResolvedValue({ id: 'sub-1' });
  });

  afterAll(async () => { await prisma.$disconnect(); });

  const validPayload = { name: 'John Doe', email: 'john@example.com', message: 'Hello, I have a question about Chatr.' };

  it('validates required fields and email', async () => {
    await request(app).post('/api/contact').send({}).expect(400);
    await request(app).post('/api/contact').send({ ...validPayload, email: 'bad' }).expect(400);
    await request(app).post('/api/contact').send({ ...validPayload, message: 'x'.repeat(5001) }).expect(400);
  });

  it('stores the enquiry and sends it through the local email transport', async () => {
    const response = await request(app).post('/api/contact').send(validPayload).expect(200);
    expect(response.body).toEqual({ success: true });
    expect(prisma.contactSubmission.create).toHaveBeenCalledWith({ data: { ...validPayload, company: null } });
    expect(emailModule.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: expect.any(String),
      replyTo: 'John Doe <john@example.com>',
      subject: expect.stringContaining('John Doe'),
      html: expect.stringMatching(/bgcolor="#0c2445"[\s\S]*John Doe/),
      text: expect.stringContaining('John Doe'),
    }));
  });

  it('keeps working if database storage fails', async () => {
    (prisma.contactSubmission.create as jest.Mock).mockRejectedValue(new Error('DB connection lost'));
    await request(app).post('/api/contact').send(validPayload).expect(200);
    expect(emailModule.sendEmail).toHaveBeenCalled();
  });

  it('returns 500 when local email delivery fails', async () => {
    (emailModule.sendEmail as jest.Mock).mockRejectedValue(new Error('sendmail error'));
    const response = await request(app).post('/api/contact').send(validPayload).expect(500);
    expect(response.body.error).toContain('Failed to send');
  });
});
