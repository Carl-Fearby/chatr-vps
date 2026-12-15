import express, { Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import { authenticateToken } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { Server } from 'socket.io';
import fs from 'fs';
import { generatePlaceholderWaveform, generateWaveformFromFile } from '../services/waveform';
const router = express.Router();

// io instance set by index.ts after server starts
let _io: Server | null = null;
export function setSocketIO(io: Server) {
  _io = io;
}

// Extend Request type to include authenticated user
interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    username: string;
  };
  file?: Express.Multer.File;
}


// Store uploads on the VPS filesystem and serve them from /uploads.
const messagesDir = path.join(__dirname, '../../uploads/messages');
const audioDir = path.join(__dirname, '../../uploads/audio');
if (!fs.existsSync(messagesDir)) fs.mkdirSync(messagesDir, { recursive: true });
if (!fs.existsSync(audioDir)) fs.mkdirSync(audioDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, file.mimetype.startsWith('audio/') ? audioDir : messagesDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    const nameWithoutExt = path.basename(file.originalname, ext);
    cb(null, `${nameWithoutExt}-${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB max (videos can be large)
  },
  fileFilter: (req, file, cb) => {
    // Allow images, audio, and common document types
    const allowedMimes = [
      // Images
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      // Audio (for voice messages)
      'audio/webm',
      'audio/mp4',
      'audio/mpeg',
      'audio/ogg',
      'audio/wav',
      'audio/x-m4a',
      // Video
      'video/mp4',
      'video/quicktime',
      'video/webm',
      // Documents
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'application/zip',
    ];

    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type: ${file.mimetype}`));
    }
  }
});

/**
 * @swagger
 * /api/messages/upload:
 *   post:
 *     summary: Upload file or image for messaging
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - file
 *               - recipientId
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: File or image to upload
 *               recipientId:
 *                 type: string
 *                 description: Recipient user ID
 *               type:
 *                 type: string
 *                 enum: [image, file, audio]
 *                 description: Type of content (image, file, or audio for voice messages)
 *     responses:
 *       200:
 *         description: File uploaded successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 messageId:
 *                   type: string
 *                 fileUrl:
 *                   type: string
 *                 fileName:
 *                   type: string
 *                 fileSize:
 *                   type: number
 *                 fileType:
 *                   type: string
 *       400:
 *         description: Bad request
 *       413:
 *         description: File too large
 */
router.post('/upload',
  authenticateToken as any,
  upload.single('file') as any,
  async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { recipientId, type, waveform, duration: durationParam, caption } = req.body;

    if (!recipientId) {
      if (req.file.path) fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Recipient ID required' });
    }

    const userId = req.user?.userId;
    if (!userId) {
      if (req.file.path) fs.unlinkSync(req.file.path);
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const isAudio = req.file.mimetype.startsWith('audio/');
    const localFilePath = req.file.path;
    const subfolder = isAudio ? 'audio' : 'messages';
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(req.file.originalname);
    const nameWithoutExt = path.basename(req.file.originalname, ext);
    const filename = `${nameWithoutExt}-${uniqueSuffix}${ext}`;

    const fileUrl = `/uploads/${subfolder}/${req.file.filename}`;

    // Use provided waveform (voice recorder) or placeholder (MP3 upload)
    let waveformData: number[] | undefined;
    let audioDurationFromWaveform: number | undefined;

    // Prefer duration sent explicitly by the client (accurate for any length).
    // NEVER calculate from waveformData.length / 10 — waveforms are always resampled
    // to a fixed bar count (e.g. 100), so length / 10 always gives 10s regardless.
    if (durationParam) {
      const parsed = parseFloat(durationParam);
      if (!isNaN(parsed) && parsed > 0) audioDurationFromWaveform = parsed;
    }

    if (waveform) {
      try {
        waveformData = JSON.parse(waveform);
      } catch {
        waveformData = undefined;
      }
    }

    // For audio without provided waveform (e.g. MP3 upload), use placeholder immediately
    const needsWaveformGeneration = isAudio && (!waveformData || waveformData.length === 0);
    if (needsWaveformGeneration) {
      waveformData = generatePlaceholderWaveform(req.file.filename);
    }

    const isVideo = req.file.mimetype.startsWith('video/');
    const messageType = isAudio ? 'audio' : isVideo ? 'video' : (type === 'image' ? 'image' : 'file');

    const message = await prisma.message.create({
      data: {
        senderId: userId,
        recipientId,
        content: isAudio ? 'Voice message' : (caption?.trim() || req.file.originalname),
        type: messageType,
        status: 'sent',
        fileUrl,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        fileType: req.file.mimetype,
        audioWaveform: waveformData,
        audioDuration: audioDurationFromWaveform,
      },
    });

    console.log(`📎 File uploaded & message created: ${req.file.originalname} → messageId: ${message.id}`);

    // Respond immediately with placeholder waveform
    res.json({
      success: true,
      messageId: message.id,
      fileUrl,
      fileName: req.file.originalname,
      fileSize: req.file.size,
      fileType: req.file.mimetype,
      waveform: waveformData,
      duration: audioDurationFromWaveform,
      needsWaveformGeneration,
    });

    // Async: generate real waveform from file and push update via socket
    if (needsWaveformGeneration && _io && localFilePath) {
      const filePath = localFilePath;
      const messageId = message.id;
      const io = _io;

      setImmediate(async () => {
        try {
          console.log(`🎵 Generating real waveform for message ${messageId}...`);
          const { waveform: realWaveform, duration } = await generateWaveformFromFile(filePath);

          // Update DB
          await prisma.message.update({
            where: { id: messageId },
            data: {
              audioWaveform: realWaveform,
              audioDuration: duration || undefined,
            },
          });

          // Push update to sender
          io.to(`user:${userId}`).emit('audio:waveform', {
            messageId,
            waveform: realWaveform,
            duration,
          });

          // Push update to recipient
          io.to(`user:${recipientId}`).emit('audio:waveform', {
            messageId,
            waveform: realWaveform,
            duration,
          });

          console.log(`✅ Real waveform generated for ${messageId}: ${realWaveform.length} bars, ${duration?.toFixed(1)}s`);
        } catch (err) {
          console.error('❌ Waveform generation failed:', err);
        }
      });
    }

  } catch (error) {
    console.error('File upload error:', error);
    if (req.file && (req.file as any).path && fs.existsSync((req.file as any).path)) {
      fs.unlinkSync((req.file as any).path);
    }
    res.status(500).json({ error: 'File upload failed' });
  }
});

/**
 * @swagger
 * /api/messages/download/{messageId}:
 *   get:
 *     summary: Download a file attachment by message ID
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: messageId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the message containing the file
 *     responses:
 *       200:
 *         description: File returned as attachment
 *         content:
 *           application/octet-stream:
 *             schema:
 *               type: string
 *               format: binary
 *       404:
 *         description: File not found
 */
// ── GET /api/messages/download/:messageId ─────────────────────────────────────
// Proxies the file through the backend so Content-Disposition: attachment
// with the original filename works consistently with local VPS storage.
router.get('/download/:messageId', authenticateToken as any, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const message = await prisma.message.findUnique({
      where: { id: String(req.params.messageId) },
      select: { fileUrl: true, fileName: true, fileType: true, senderId: true, recipientId: true },
    });

    if (!message?.fileUrl) {
      return res.status(404).json({ error: 'File not found' });
    }

    if (message.senderId !== userId && message.recipientId !== userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const originalName = message.fileName || 'download';
    res.setHeader('Content-Disposition', `attachment; filename="${originalName}"`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (message.fileType) res.setHeader('Content-Type', message.fileType);

    const urlPath = message.fileUrl.replace(/^https?:\/\/[^/]+/, '');
    const diskPath = path.resolve(path.join(__dirname, '../../', urlPath));
    if (!fs.existsSync(diskPath)) {
      return res.status(404).json({ error: 'File not found on disk' });
    }
    res.sendFile(diskPath);
  } catch (err) {
    console.error('❌ Download error:', err);
    res.status(500).json({ error: 'Download failed' });
  }
});

export default router;

