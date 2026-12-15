import fs from 'fs';
import path from 'path';
import { deleteMessageFiles } from '../lib/widgetHousekeeping';

const messagesDir = path.resolve(__dirname, '../../uploads/messages');

describe('widget attachment housekeeping', () => {
  it('deletes uploaded message files and ignores paths outside uploads/messages', async () => {
    const filename = `.housekeeping-test-${process.pid}-${Date.now()}.txt`;
    const filePath = path.join(messagesDir, filename);
    fs.mkdirSync(messagesDir, { recursive: true });
    fs.writeFileSync(filePath, 'test');

    const outsideName = `.housekeeping-outside-${process.pid}.txt`;
    const outsidePath = path.resolve(__dirname, '../../uploads', outsideName);
    fs.writeFileSync(outsidePath, 'keep');

    try {
      await deleteMessageFiles([
        `/uploads/messages/${filename}`,
        `https://localhost:3000/uploads/messages/${filename}`,
        `/uploads/messages/../${outsideName}`,
      ]);

      expect(fs.existsSync(filePath)).toBe(false);
      expect(fs.existsSync(outsidePath)).toBe(true);
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      if (fs.existsSync(outsidePath)) fs.unlinkSync(outsidePath);
    }
  });
});
