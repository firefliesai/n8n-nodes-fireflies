import { createHmac, timingSafeEqual } from 'node:crypto';

/** Check Fireflies' `X-Hub-Signature` (`sha256=<hex>`) against the raw request bytes. */
export function verifyWebhookSignature(
  secret: string,
  rawBody: Buffer | string,
  signature: string | undefined,
): boolean {
  if (!secret || !signature) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const signatureBytes = Buffer.from(signature, 'utf8');
  return (
    expectedBytes.length === signatureBytes.length && timingSafeEqual(expectedBytes, signatureBytes)
  );
}
