// Cloudflare R2 presigned GET URLs (AWS Signature Version 4, query string auth).
// Pure WebCrypto - used only when a resource row has storage_provider = 'r2'.
import { bytesToHex, hmacSha256Raw, sha256Hex } from './crypto.ts';

export interface R2PresignOptions {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  key: string;
  expiresInSeconds?: number;
  /** Forces "Save as" with this filename (response-content-disposition). */
  downloadFileName?: string;
  now?: Date;
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function toAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

export async function presignR2GetUrl(options: R2PresignOptions): Promise<string> {
  const { accountId, accessKeyId, secretAccessKey, bucket, key } = options;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !key) {
    throw new Error('R2 storage is not fully configured');
  }
  const region = 'auto';
  const service = 's3';
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const now = options.now ?? new Date();
  const { amzDate, dateStamp } = toAmzDate(now);
  const expires = Math.min(Math.max(Math.trunc(options.expiresInSeconds ?? 90), 10), 3600);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const canonicalUri = `/${encodeRfc3986(bucket)}/${key.split('/').map(encodeRfc3986).join('/')}`;

  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  if (options.downloadFileName) {
    params['response-content-disposition'] =
      `attachment; filename="${options.downloadFileName.replace(/["\\\r\n]/g, '_')}"`;
  }
  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(params[k])}`)
    .join('&');

  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const enc = new TextEncoder();
  let signingKey = await hmacSha256Raw(enc.encode(`AWS4${secretAccessKey}`), enc.encode(dateStamp));
  signingKey = await hmacSha256Raw(signingKey, enc.encode(region));
  signingKey = await hmacSha256Raw(signingKey, enc.encode(service));
  signingKey = await hmacSha256Raw(signingKey, enc.encode('aws4_request'));
  const signature = bytesToHex(await hmacSha256Raw(signingKey, enc.encode(stringToSign)));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
