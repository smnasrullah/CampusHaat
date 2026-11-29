/**
 * Values for the accounts and things one run creates. Unique per call, so specs never collide and a re-run on the
 * same throwaway database still works. These exist only in test databases (CLAUDE.md: no demo data anywhere else).
 */
import { randomBytes, randomInt } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

export const PASSWORD = 'E2e-Passw0rd!x9';
export const tag = () => randomBytes(4).toString('hex');
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join('');
export const newPhone = () => `017${digits(8)}`;
export const newEmail = (prefix = 'e2e') => `${prefix}-${tag()}@example.com`;
export const newNid = () => `${randomInt(1, 10)}${digits(9)}`;
export const newTrxId = () => `E2E${tag().toUpperCase()}`;

/** A real, decodable PNG (the API checks magic bytes and re-encodes listing photos). */
export function png(width = 64, height = 40): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x77)]);
  const pixels = deflateSync(Buffer.concat(Array<Buffer>(height).fill(row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}
export const pngFile = (name: string) => ({ name, mimeType: 'image/png', buffer: png() });
