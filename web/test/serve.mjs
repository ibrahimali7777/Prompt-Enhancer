// A small file server for the tests.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', txt: 'text/plain', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
export async function serve(folder) {
  const server = http.createServer(async (req, res) => {
    let file = path.join(folder, path.normalize(new URL(req.url, 'http://x').pathname));
    if (file.endsWith('/')) file += 'index.html';
    try {
      const data = await fs.readFile(file);
      res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] ?? 'application/octet-stream' }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((go) => server.listen(0, '127.0.0.1', go));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}
