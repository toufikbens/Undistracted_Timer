#!/usr/bin/env node
// Local preview server for the web app.
// Unlike `python3 -m http.server`, this supports HTTP Range requests (required
// by Safari for local <video> playback) and disables caching during development.

import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../web", import.meta.url)));
const port = Number(process.env.PORT) || 5173;
const host = process.env.HOST || "127.0.0.1";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json"
};

function resolveRequestPath(urlPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }

  if (pathname.endsWith("/")) pathname += "index.html";
  const filePath = resolve(join(root, normalize(pathname)));
  if (filePath !== root && !filePath.startsWith(root + sep)) return null;
  return filePath;
}

function sendError(res, status, message) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(message);
}

const server = createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    sendError(res, 405, "Method not allowed");
    return;
  }

  let filePath = resolveRequestPath(req.url || "/");
  if (!filePath) {
    sendError(res, 400, "Bad request");
    return;
  }

  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, "index.html");
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    sendError(res, 404, "Not found");
    return;
  }

  const stats = statSync(filePath);
  const size = stats.size;
  const contentType = MIME_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream";
  const rangeHeader = req.headers.range;
  const baseHeaders = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Last-Modified": stats.mtime.toUTCString()
  };

  let start = 0;
  let end = size - 1;
  let status = 200;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (match[1] === "" && match[2] === "")) {
      res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }

    if (match[1] === "") {
      const suffixLength = Number(match[2]);
      start = Math.max(0, size - suffixLength);
    } else {
      start = Number(match[1]);
      if (match[2] !== "") end = Math.min(size - 1, Number(match[2]));
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }

    status = 206;
    baseHeaders["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }

  const contentLength = size === 0 ? 0 : end - start + 1;
  res.writeHead(status, { ...baseHeaders, "Content-Length": contentLength });

  if (req.method === "HEAD" || contentLength === 0) {
    res.end();
    return;
  }

  const stream = createReadStream(filePath, { start, end });
  stream.on("error", () => {
    if (!res.headersSent) sendError(res, 500, "Could not read file");
    else res.destroy();
  });
  stream.pipe(res);
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. Try PORT=5174 npm run web:serve`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`Serving web/ at http://localhost:${port}`);
});
