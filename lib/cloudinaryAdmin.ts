export type CloudinaryResource = {
  public_id: string;
  bytes: number;
  created_at: string;
  secure_url: string;
  format: string;
};

function credentials() {
  const cloudName = process.env.CLOUDINARY_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) throw new Error('Image storage is not configured.');
  return {
    cloudName,
    auth: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
  };
}

// Lists every uploaded image under the given folder prefix (paginated).
export async function listCloudinaryResources(prefix: string): Promise<CloudinaryResource[]> {
  const { cloudName, auth } = credentials();
  const resources: CloudinaryResource[] = [];
  let cursor: string | undefined;
  do {
    const url = new URL(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/upload`);
    url.searchParams.set('prefix', prefix);
    url.searchParams.set('max_results', '500');
    if (cursor) url.searchParams.set('next_cursor', cursor);
    const response = await fetch(url, {
      headers: { Authorization: auth },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    const payload = await response.json() as { resources?: CloudinaryResource[]; next_cursor?: string; error?: { message?: string } };
    if (!response.ok) throw new Error(payload.error?.message || 'Cloudinary could not list the media library.');
    resources.push(...(payload.resources ?? []));
    cursor = payload.next_cursor;
  } while (cursor && resources.length < 20_000);
  return resources;
}

// Deletes resources by public_id in batches of 100 and reports how many
// Cloudinary confirmed as deleted.
export async function deleteCloudinaryResources(publicIds: string[]): Promise<number> {
  const { cloudName, auth } = credentials();
  let deleted = 0;
  for (let index = 0; index < publicIds.length; index += 100) {
    const body = new URLSearchParams();
    for (const publicId of publicIds.slice(index, index + 100)) body.append('public_ids[]', publicId);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/upload`, {
      method: 'DELETE',
      headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(30_000),
    });
    const payload = await response.json() as { deleted?: Record<string, string>; error?: { message?: string } };
    if (!response.ok) throw new Error(payload.error?.message || 'Cloudinary could not delete the selected images.');
    deleted += Object.values(payload.deleted ?? {}).filter((state) => state === 'deleted').length;
  }
  return deleted;
}

// Derives the public_id from a Cloudinary delivery URL, tolerating optional
// transformation segments and version markers.
export function extractCloudinaryPublicId(url: string): string | null {
  const match = /res\.cloudinary\.com\/[^/]+\/image\/upload\/(.+)$/.exec(url);
  if (!match) return null;
  const segments = match[1].split(/[?#]/)[0].split('/');
  while (segments.length > 1 && (segments[0].includes(',') || /^v\d+$/.test(segments[0]))) segments.shift();
  const joined = segments.join('/');
  return joined ? decodeURIComponent(joined.replace(/\.[a-z0-9]+$/i, '')) : null;
}
