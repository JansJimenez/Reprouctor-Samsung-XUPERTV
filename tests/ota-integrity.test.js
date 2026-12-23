const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const updater = require("../webos/services/com.webosflux.xuptertv.fidelity.service/updater");

test("OTA checksum comparison accepts only the exact advertised SHA-256", () => {
  const digest = "f5e10ea7aca0243247fa9242c317ebb7d8308a6f9061a48df18c75ed0fd9bbaa";

  assert.equal(updater.sha256Matches(digest.toUpperCase(), digest), true);
  assert.equal(updater.sha256Matches(digest, "6b802c9bafe4c137736164a18e39c1a4aef82cc26906dc7698431b614f34fe4b"), false);
  assert.equal(updater.sha256Matches(digest, ""), false);
});

function download(url, target, expectedSha256) {
  return new Promise((resolve, reject) => {
    updater.downloadFile(url, target, () => {}, (error, downloadedPath) => {
      if (error) return reject(error);
      resolve(downloadedPath);
    }, 6, expectedSha256);
  });
}

test("OTA download retains checksum verification through redirects and removes mismatches", async () => {
  const content = Buffer.from("verified OTA payload");
  const digest = crypto.createHash("sha256").update(content).digest("hex");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xuper-ota-"));
  const server = http.createServer((request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { Location: "/package.ipk" });
      return response.end();
    }
    response.writeHead(200, { "Content-Length": String(content.length) });
    response.end(content);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/redirect";
  const valid = path.join(dir, "valid.ipk");
  const invalid = path.join(dir, "invalid.ipk");

  try {
    assert.equal(await download(url, valid, digest), valid);
    assert.deepEqual(fs.readFileSync(valid), content);
    await assert.rejects(download(url, invalid, "6b802c9bafe4c137736164a18e39c1a4aef82cc26906dc7698431b614f34fe4b"));
    assert.equal(fs.existsSync(invalid), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
