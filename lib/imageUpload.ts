import { createHash } from 'node:crypto';

const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
export const MAX_IMAGE_MB = 20;
const MAX_BYTES = MAX_IMAGE_MB * 1024 * 1024;

function detectedType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp' && /heic|heix|hevc|hevx|mif1/.test(buffer.toString('ascii', 8, 12))) return 'image/heic';
  return null;
}

// Direct-to-Cloudinary uploads: the browser asks for this signature, then
// posts the file straight to Cloudinary. Keeps large files (up to 20 MB) off
// our API routes, which hosting platforms cap at a few MB of request body.
export function signDirectUpload(folder: string) {
  if (!process.env.CLOUDINARY_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error('Image storage is not configured.');
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash('sha1')
    .update(`folder=${folder}&timestamp=${timestamp}${process.env.CLOUDINARY_API_SECRET}`)
    .digest('hex');
  return {
    cloudName: process.env.CLOUDINARY_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    timestamp,
    folder,
    signature,
    maxBytes: MAX_BYTES,
  };
}

export async function uploadImageFromRequest(request: Request, folder: string) {
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw new Error('Select an image to upload.');
  if (file.size <= 0 || file.size > MAX_BYTES) throw new Error(`Images must be ${MAX_IMAGE_MB} MB or smaller.`);
  if (!allowedTypes.has(file.type.toLowerCase())) throw new Error('Use JPEG, PNG, WebP or HEIC images only.');
  const buffer = Buffer.from(await file.arrayBuffer());
  const detectedMime = detectedType(buffer);
  if (!detectedMime || (detectedMime !== file.type && !(detectedMime === 'image/heic' && ['image/heic', 'image/heif'].includes(file.type)))) {
    throw new Error('The uploaded file does not match its image type.');
  }
  if (!process.env.CLOUDINARY_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error('Image storage is not configured.');
  }
  const cloudName = process.env.CLOUDINARY_NAME as string;
  const apiKey = process.env.CLOUDINARY_API_KEY as string;
  const apiSecret = process.env.CLOUDINARY_API_SECRET as string;
  const timestamp = Math.floor(Date.now() / 1000);
  const uploadSignature = createHash('sha1')
    .update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`)
    .digest('hex');
  const upload = new FormData();
  upload.set('file', new Blob([new Uint8Array(buffer)], { type: detectedMime }), file.name);
  upload.set('api_key', apiKey);
  upload.set('timestamp', String(timestamp));
  upload.set('folder', folder);
  upload.set('signature', uploadSignature);

  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
    method: 'POST',
    body: upload,
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json() as { secure_url?: string; public_id?: string; error?: { message?: string } };
  if (!response.ok || !result.secure_url || !result.public_id) {
    throw new Error(result.error?.message || 'Image storage rejected the upload.');
  }
  return { url: result.secure_url, publicId: result.public_id };
}
