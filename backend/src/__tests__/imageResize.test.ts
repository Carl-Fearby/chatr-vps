import fs from 'fs';

const mockSharpInstance = {
  resize: jest.fn().mockReturnThis(),
  jpeg: jest.fn().mockReturnThis(),
  toBuffer: jest.fn().mockResolvedValue(Buffer.from('fake-image')),
};

jest.mock('sharp', () => jest.fn(() => mockSharpInstance));

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  unlinkSync: jest.fn(),
}));

import {
  processImageVariants,
  deleteImageVariants,
  getVariantUrl,
  PROFILE_VARIANTS,
  COVER_VARIANTS,
  ImageVariant,
} from '../lib/imageResize';

describe('imageResize', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, NODE_ENV: 'test', BACKEND_URL: 'http://localhost:3001' };

    // Re-establish mock implementations after resetMocks
    const sharp = require('sharp');
    sharp.mockImplementation(() => mockSharpInstance);
    mockSharpInstance.resize.mockReturnThis();
    mockSharpInstance.jpeg.mockReturnThis();
    mockSharpInstance.toBuffer.mockResolvedValue(Buffer.from('fake-image'));

    (fs.existsSync as jest.Mock).mockReturnValue(true);
    (fs.mkdirSync as jest.Mock).mockReturnValue(undefined);
    (fs.writeFileSync as jest.Mock).mockReturnValue(undefined);
    (fs.unlinkSync as jest.Mock).mockReturnValue(undefined);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  // ── Constants ──────────────────────────────────────────────────────────────

  describe('PROFILE_VARIANTS', () => {
    it('should have three variants with expected suffixes', () => {
      expect(PROFILE_VARIANTS).toHaveLength(3);
      const suffixes = PROFILE_VARIANTS.map((v) => v.suffix);
      expect(suffixes).toEqual(['', '-md', '-sm']);
    });

    it('should have width and height for each variant', () => {
      for (const v of PROFILE_VARIANTS) {
        expect(v.width).toBeGreaterThan(0);
        expect(v.height).toBeGreaterThan(0);
      }
    });
  });

  describe('COVER_VARIANTS', () => {
    it('should have two variants with expected suffixes', () => {
      expect(COVER_VARIANTS).toHaveLength(2);
      const suffixes = COVER_VARIANTS.map((v) => v.suffix);
      expect(suffixes).toEqual(['', '-sm']);
    });

    it('should have width and height for each variant', () => {
      for (const v of COVER_VARIANTS) {
        expect(v.width).toBeGreaterThan(0);
        expect(v.height).toBeGreaterThan(0);
      }
    });
  });

  // ── getVariantUrl ──────────────────────────────────────────────────────────

  describe('getVariantUrl', () => {
    it('should return original URL for empty suffix', () => {
      expect(getVariantUrl('http://example.com/img.jpg', '')).toBe(
        'http://example.com/img.jpg',
      );
    });

    it('should insert suffix before .jpg', () => {
      expect(getVariantUrl('http://example.com/img.jpg', '-sm')).toBe(
        'http://example.com/img-sm.jpg',
      );
    });

    it('should preserve query parameters', () => {
      expect(getVariantUrl('http://example.com/img.jpg?v=1', '-md')).toBe(
        'http://example.com/img-md.jpg?v=1',
      );
    });
  });

  // ── processImageVariants ───────────────────────────────────────────────────

  describe('processImageVariants', () => {
    const buffer = Buffer.from('test-image-data');
    const variants: ImageVariant[] = [
      { suffix: '', width: 400, height: 400 },
      { suffix: '-sm', width: 96, height: 96 },
    ];

    it('should create a variant for each size', async () => {
      await processImageVariants(buffer, 'avatar.png', 'profiles', variants);

      const sharp = require('sharp');
      expect(sharp).toHaveBeenCalledTimes(2);
    });

    it('should return the base URL (full-size variant)', async () => {
      const url = await processImageVariants(buffer, 'avatar.png', 'profiles', variants);

      expect(url).toBe('/uploads/profiles/avatar.jpg');
    });

    it('should write to local filesystem in dev mode', async () => {
      await processImageVariants(buffer, 'photo.jpg', 'covers', variants);

      expect(fs.writeFileSync).toHaveBeenCalledTimes(2);
      const firstCallPath = (fs.writeFileSync as jest.Mock).mock.calls[0][0];
      expect(firstCallPath).toContain('covers');
      expect(firstCallPath).toContain('photo.jpg');
    });

    it('should create directory if it does not exist', async () => {
      (fs.existsSync as jest.Mock).mockReturnValue(false);

      await processImageVariants(buffer, 'img.png', 'profiles', variants);

      expect(fs.mkdirSync).toHaveBeenCalledWith(expect.any(String), { recursive: true });
    });

    it('should strip original extension and use .jpg', async () => {
      const url = await processImageVariants(buffer, 'photo.webp', 'uploads', [
        { suffix: '', width: 200, height: 200 },
      ]);

      expect(url).toContain('photo.jpg');
      expect(url).not.toContain('.webp');
    });

    it('should handle single variant', async () => {
      const singleVariant: ImageVariant[] = [{ suffix: '', width: 100, height: 100 }];
      const url = await processImageVariants(buffer, 'test.png', 'dir', singleVariant);

      expect(url).toBe('/uploads/dir/test.jpg');
      const sharp = require('sharp');
      expect(sharp).toHaveBeenCalledTimes(1);
    });
  });

  // ── deleteImageVariants ────────────────────────────────────────────────────

  describe('deleteImageVariants', () => {
    const variants: ImageVariant[] = [
      { suffix: '', width: 400, height: 400 },
      { suffix: '-sm', width: 96, height: 96 },
    ];

    it('should remove files from local filesystem', async () => {
      await deleteImageVariants('http://localhost:3001/uploads/profiles/avatar.jpg', variants);

      expect(fs.unlinkSync).toHaveBeenCalledTimes(2);
    });

    it('should do nothing when URL is empty', async () => {
      await deleteImageVariants('', variants);

      expect(fs.unlinkSync).not.toHaveBeenCalled();
    });

    it('should not throw when file does not exist', async () => {
      (fs.existsSync as jest.Mock).mockReturnValue(false);

      await expect(
        deleteImageVariants('http://localhost:3001/uploads/profiles/avatar.jpg', variants),
      ).resolves.toBeUndefined();

      expect(fs.unlinkSync).not.toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      (fs.unlinkSync as jest.Mock).mockImplementation(() => {
        throw new Error('Permission denied');
      });

      await expect(
        deleteImageVariants('http://localhost:3001/uploads/profiles/avatar.jpg', variants),
      ).resolves.toBeUndefined();
    });
  });

});
