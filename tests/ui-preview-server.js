const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const previewFile = path.join(root, "tests", "ui-preview.html");
const cssRoot = path.join(root, "webos", "fidelity", "css") + path.sep;
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = http.createServer((request, response) => {
  let requestedPath;
  try {
    requestedPath = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
  } catch (error) {
    response.writeHead(400).end("Bad request");
    return;
  }
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end("Method not allowed");
    return;
  }
  const filePath = path.resolve(root, "." + requestedPath);
  if (
    (filePath !== root && !filePath.startsWith(root + path.sep)) ||
    (filePath !== previewFile && !filePath.startsWith(cssRoot))
  ) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  fs.readFile(filePath, (error, body) => {
    if (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500).end("Not found");
      return;
    }
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(body);
  });
});

server.listen(4173, "127.0.0.1", () => {
  console.log("UI preview available at http://127.0.0.1:4173/tests/ui-preview.html");
});
setTimeout(() => server.close(), 180000).unref();
