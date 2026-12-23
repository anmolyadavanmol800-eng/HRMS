import './loadEnv.js';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { parseSelfie } from './utils/punch.js';
import { StoredFile } from './models.js';

const bucket = process.env.S3_BUCKET;
const useS3 = Boolean(bucket && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY);
// The AWS SDK is only loaded when S3 is configured, so local storage works without it.
const s3 = useS3 ? await import('@aws-sdk/client-s3') : null;
const presigner = useS3 ? await import('@aws-sdk/s3-request-presigner') : null;
const client = useS3 ? new s3.S3Client({
  region: process.env.S3_REGION || 'auto',
  endpoint: process.env.S3_ENDPOINT || undefined,
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
}) : null;
// local = files on this server's disk (fine for a normal server / VPS)
// db    = files inside MongoDB (use on free hosts like Render where the disk is erased on every restart)
// Default: db in production, local while developing. S3 wins whenever it is configured.
const driver = useS3 ? 's3' : (process.env.STORAGE_DRIVER || (process.env.NODE_ENV === 'production' ? 'db' : 'local'));
const useDb = driver === 'db';
const localDir = path.resolve(process.env.PRIVATE_UPLOAD_DIR || 'private_uploads');
if (!useDb) await fs.mkdir(localDir, { recursive: true });
const safeExt = (name='') => path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);

export async function storeBuffer(buffer, { originalName='file', contentType='application/octet-stream', folder='documents' }={}) {
  const id = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${safeExt(originalName)}`;
  if (useS3) {
    const key = `${(process.env.S3_PREFIX || 'peopleflow').replace(/^\/+|\/+$/g,'')}/${folder}/${id}`;
    await client.send(new s3.PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType, ServerSideEncryption: process.env.S3_SSE || undefined }));
    return { filename: id, storageKey: key, storageProvider: 's3', size: buffer.length };
  }
  if (useDb) {
    const row = await StoredFile.create({ data: buffer, contentType, size: buffer.length });
    return { filename: id, storageKey: String(row._id), storageProvider: 'db', size: buffer.length };
  }
  await fs.writeFile(path.join(localDir, id), buffer, { flag: 'wx', mode: 0o600 });
  return { filename: id, storageKey: id, storageProvider: 'local', size: buffer.length };
}

export async function storeDataUrl(dataUrl, folder='attendance') {
  const { buffer, contentType, ext } = parseSelfie(dataUrl); // throws a 400 for anything that is not a real image
  const saved = await storeBuffer(buffer, { originalName: `selfie.${ext}`, contentType, folder });
  return `storage://${saved.storageProvider}/${saved.storageKey}`;
}

export async function signedDownload(storageKey, storageProvider='local', expiresIn=300, filename) {
  if (storageProvider === 's3') {
    if (!useS3) throw new Error('S3 storage is not configured on this server');
    const command = new s3.GetObjectCommand({ Bucket: bucket, Key: storageKey, ResponseContentDisposition: filename ? `attachment; filename="${String(filename).replace(/["\r\n]/g,'')}"` : undefined });
    return presigner.getSignedUrl(client, command, { expiresIn });
  }
  return null;
}

export async function deleteStored(storageKey, storageProvider='local') {
  if (!storageKey) return;
  if (storageProvider === 's3') {
    if (!useS3) return;
    await client.send(new s3.DeleteObjectCommand({ Bucket: bucket, Key: storageKey }));
  } else if (storageProvider === 'db') {
    if (mongoose.isValidObjectId(storageKey)) await StoredFile.deleteOne({ _id: storageKey });
  } else {
    await fs.unlink(path.join(localDir, path.basename(storageKey))).catch(()=>{});
  }
}

/** Returns { data, contentType } for a file kept in MongoDB, or null. */
export async function readDbFile(storageKey) {
  if (!mongoose.isValidObjectId(storageKey)) return null;
  const row = await StoredFile.findById(storageKey).lean();
  return row ? { data: Buffer.from(row.data.buffer ?? row.data), contentType: row.contentType || 'application/octet-stream' } : null;
}

export async function localFilePath(storageKey) { return path.join(localDir, path.basename(storageKey)); }
export function storageStatus() { return { provider: driver, configured: useS3, bucket: useS3 ? bucket : null }; }
