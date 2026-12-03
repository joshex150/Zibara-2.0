'use client';

export const MAX_IMAGE_MB = 20;
export const IMAGE_UPLOAD_HINT = `JPEG, PNG, WebP or HEIC — up to ${MAX_IMAGE_MB} MB per image.`;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

const ALLOWED_TYPES = new Set(IMAGE_ACCEPT.split(','));

type SignedUpload = {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  folder: string;
  signature: string;
};

// Uploads a file straight from the browser to Cloudinary using a short-lived
// signature from our API. This supports files up to MAX_IMAGE_MB regardless of
// any request-body limits on our own server. Throws with a readable message.
export async function uploadImage(file: File, signEndpoint = '/api/upload/sign'): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type.toLowerCase())) {
    throw new Error(`"${file.name}" is not a supported image. Use JPEG, PNG, WebP or HEIC.`);
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_MB * 1024 * 1024) {
    throw new Error(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB — the maximum is ${MAX_IMAGE_MB} MB.`);
  }

  const signResponse = await fetch(signEndpoint, { method: 'POST' });
  const signPayload = await signResponse.json().catch(() => null);
  if (!signResponse.ok || !signPayload?.success) {
    throw new Error(signPayload?.error || 'Could not authorize the upload. Please try again.');
  }
  const signed = signPayload.data as SignedUpload;

  const body = new FormData();
  body.set('file', file);
  body.set('api_key', signed.apiKey);
  body.set('timestamp', String(signed.timestamp));
  body.set('folder', signed.folder);
  body.set('signature', signed.signature);

  const uploadResponse = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloudName)}/image/upload`,
    { method: 'POST', body },
  );
  const result = await uploadResponse.json().catch(() => null) as { secure_url?: string; error?: { message?: string } } | null;
  if (!uploadResponse.ok || !result?.secure_url) {
    throw new Error(result?.error?.message || `Uploading "${file.name}" failed. Please try again.`);
  }
  return result.secure_url;
}
