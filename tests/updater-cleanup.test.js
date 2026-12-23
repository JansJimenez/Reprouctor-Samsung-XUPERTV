"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const service = path.join(__dirname, "../webos/services/com.webosflux.xuptertv.fidelity.service");
const { removeOldInstallers } = require(path.join(service, "updater.js"));

test("startup removes only XuperTV installers that are already installed", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xuper-cleanup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ipk = (version) => "com.webosflux.xuptertv.fidelity_" + version + "_all.ipk";
  const kept = [ipk("3.1.160"), ipk("3.2.0"), "com.other.app_1.0.0_all.ipk", "xuper-session.json", ipk("3.1.9") + ".part"].sort();
  for (const name of [ipk("3.1.9"), ipk("3.1.158"), ipk("3.1.159"), ...kept]) fs.writeFileSync(path.join(dir, name), "x");
  removeOldInstallers("3.1.159", dir);
  assert.deepEqual(fs.readdirSync(dir).sort(), kept);
});

test("a missing folder does not break startup", () => {
  assert.doesNotThrow(() => removeOldInstallers("3.1.159", path.join(os.tmpdir(), "xuper-missing-folder")));
});

test("the service cleans installers with its own version after starting", () => {
  const index = fs.readFileSync(path.join(service, "index.js"), "utf8");
  assert.match(index, /setTimeout\(function \(\) \{\s*updater\.removeOldInstallers\(pkg\.version, "\/tmp"\);\s*\}, 15e3\)/);
});
