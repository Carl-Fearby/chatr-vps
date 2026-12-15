#!/usr/bin/env node

/**
 * Cleanup orphaned uploads.
 *
 * Scans every public database table for /uploads/... references, keeps those
 * files (and their -md/-sm image variants), and deletes all other files in
 * uploads/. Run with --dry-run to preview without deleting anything.
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config();

const uploadsDir = path.resolve(__dirname, '../../uploads');
const dryRun = process.argv.includes('--dry-run');
const protectedRootFiles = new Set(['default-profile.jpg']);

function addProtectedVariants(filePath, protectedFiles) {
  protectedFiles.add(filePath);
  if (/\.jpg$/i.test(filePath)) {
    protectedFiles.add(filePath.replace(/\.jpg$/i, '-md.jpg'));
    protectedFiles.add(filePath.replace(/\.jpg$/i, '-sm.jpg'));
  }
}

function normalizeUploadPath(ref) {
  if (typeof ref !== 'string') return null;
  const rawPath = ref.split('?')[0].split('#')[0];
  const match = rawPath.match(/\/uploads\/(.+)$/);
  if (!match) return null;
  let relative;
  try {
    relative = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const fullPath = path.resolve(uploadsDir, relative);
  if (!fullPath.startsWith(uploadsDir + path.sep)) return null;
  return fullPath;
}

function walkFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const protectedFiles = new Set();
  try {
    const tables = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    );

    const refs = new Set();
    for (const { table_name: table } of tables.rows) {
      const result = await client.query(`SELECT * FROM "${table}"`);
      for (const row of result.rows) {
        const text = JSON.stringify(row);
        for (const match of text.matchAll(/\/uploads\/[^"\\\s)]+/g)) {
          refs.add(match[0]);
        }
      }
    }

    for (const ref of refs) {
      const filePath = normalizeUploadPath(ref);
      if (filePath) addProtectedVariants(filePath, protectedFiles);
    }
  } finally {
    await client.end().catch(() => {});
  }

  for (const name of protectedRootFiles) {
    protectedFiles.add(path.join(uploadsDir, name));
  }

  const allFiles = walkFiles(uploadsDir);
  const orphans = allFiles.filter((file) => !protectedFiles.has(file));
  const totalBytes = allFiles.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  const orphanBytes = orphans.reduce((sum, file) => sum + fs.statSync(file).size, 0);

  console.log(`Uploads folder: ${uploadsDir}`);
  console.log(`Files total: ${allFiles.length} (${(totalBytes / 1048576).toFixed(1)} MB)`);
  console.log(`Referenced files kept: ${allFiles.filter((f) => protectedFiles.has(f)).length}`);
  console.log(`Orphan files: ${orphans.length} (${(orphanBytes / 1048576).toFixed(1)} MB)`);

  if (dryRun) {
    console.log('Dry run only. No files deleted.');
    return;
  }

  let deleted = 0;
  let deletedBytes = 0;
  for (const file of orphans) {
    const size = fs.statSync(file).size;
    fs.unlinkSync(file);
    deleted += 1;
    deletedBytes += size;
  }
  console.log(`Deleted ${deleted} orphan files (${(deletedBytes / 1048576).toFixed(1)} MB).`);
}

main().catch((err) => {
  console.error('Upload cleanup failed:', err.message);
  process.exit(1);
});
