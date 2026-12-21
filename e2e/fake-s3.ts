import { createServer } from 'node:http';

const FAKE_S3_PORT = 3195;
export const FAKE_S3_URL = `http://127.0.0.1:${FAKE_S3_PORT}`;

/** The SDK sends uploads in signed chunks: "<size in hex>;…\r\n<bytes>\r\n". */
function unchunk(body: Buffer) {
  const parts: Buffer[] = [];
  let at = 0;
  while (at < body.length) {
    const lineEnd = body.indexOf('\r\n', at);
    const size = parseInt(body.subarray(at, lineEnd).toString(), 16);
    if (!size) break;
    parts.push(body.subarray(lineEnd + 2, lineEnd + 2 + size));
    at = lineEnd + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

/** Answers like S3, for one bucket. Files stay in memory. Refuses files that aren't encrypted. */
export function startFakeS3() {
  const files = new Map<string, Buffer>();
  createServer(async (req, res) => {
    const key = new URL(req.url ?? '/', FAKE_S3_URL).pathname;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const file = files.get(key);
    if (req.method === 'PUT') {
      if (req.headers['x-amz-server-side-encryption'] !== 'AES256') {
        res.statusCode = 403;
        return res.end();
      }
      const body = Buffer.concat(chunks);
      const chunked = String(req.headers['x-amz-content-sha256']).startsWith('STREAMING');
      files.set(key, chunked ? unchunk(body) : body);
      return res.end();
    }
    if (req.method === 'DELETE') {
      files.delete(key);
      res.statusCode = 204;
      return res.end();
    }
    if (!file) {
      res.writeHead(404, { 'content-type': 'application/xml' });
      return res.end('<Error><Code>NoSuchKey</Code></Error>');
    }
    res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': file.length });
    res.end(file);
  }).listen(FAKE_S3_PORT, '127.0.0.1');
}
