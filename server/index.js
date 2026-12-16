import http from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeRepository, MAX_CHANGES } from "./analyzer.js";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryArgument = process.argv[2] ?? process.env.IMPACT_REPO ?? process.cwd();
const repositoryRoot = await realpath(path.resolve(repositoryArgument));
const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 3000);
const MAX_BODY_BYTES = 16 * 1024;
const PUBLIC_FILES = new Set(["index.html", "styles.css", "src/app.js"]);
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      throw Object.assign(new Error("Request body is too large."), { status: 413 });
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

function isLocalRequest(request) {
  try {
    const hostName = new URL(`http://${request.headers.host}`).hostname;
    if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(hostName)) return false;
    if (!request.headers.origin) return true;
    const originHost = new URL(request.headers.origin).hostname;
    return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(originHost);
  } catch {
    return false;
  }
}

async function serveStatic(pathname, response) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }
  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.slice(1);
  if (!PUBLIC_FILES.has(relativePath)) {
    response.writeHead(404).end("Not found");
    return;
  }
  const filePath = path.resolve(appRoot, relativePath);
  try {
    if (!(await stat(filePath)).isFile()) {
      response.writeHead(404).end("Not found");
      return;
    }
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[path.extname(filePath)],
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    });
    createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(404).end("Not found");
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (!isLocalRequest(request)) {
    response.writeHead(403).end("Local requests only");
    return;
  }
  if (request.method === "GET" && url.pathname === "/favicon.ico") {
    response.writeHead(204).end();
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/analysis") {
    try {
      sendJson(response, 200, await analyzeRepository(repositoryRoot));
    } catch (error) {
      sendJson(response, 500, { error: error.message });
    }
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/impact") {
    try {
      const payload = await readJson(request);
      const files = payload?.files;
      if (!Array.isArray(files) || files.length === 0 || files.length > MAX_CHANGES) {
        sendJson(response, 400, { error: `Select between 1 and ${MAX_CHANGES} files.` });
        return;
      }
      const analysis = await analyzeRepository(repositoryRoot, files);
      sendJson(response, 200, { impacts: analysis.impacts });
    } catch (error) {
      sendJson(response, error.status ?? (error instanceof TypeError ? 400 : 500), { error: error.message });
    }
    return;
  }
  if (request.method === "GET") {
    await serveStatic(url.pathname, response);
    return;
  }
  response.writeHead(405, { Allow: "GET, POST" }).end("Method not allowed");
});

server.listen(port, host, () => {
  console.log(`Change impact explorer listening on http://${host}:${port}`);
  console.log(`Analyzing Git repository at ${repositoryRoot}`);
});
