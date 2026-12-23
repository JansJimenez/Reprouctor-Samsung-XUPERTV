'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const service = path.join(__dirname, '../webos/services/com.webosflux.xuptertv.fidelity.service');
const dnsx = require(path.join(service, 'dnsx.js'));
const netdiag = require(path.join(service, 'netdiag.js'));

async function portal(status) {
  const server = http.createServer((req, res) => { res.statusCode = status; res.end('x'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/portalCore/v8/active';
  const layers = await new Promise((done) => netdiag.runLayers({ portalUrl: url, liveUrl: url, session: {} }, (e, r) => done(r)));
  server.close();
  return layers;
}

test('a POST-only portal that answers 405 is reported as alive', async () => {
  const layers = await portal(405);
  assert.equal(layers.portal.ok, true);
  assert.equal(layers.portal.status, undefined, 'the report must read "Portal: OK"');
  assert.equal(layers.live.ok, false, 'a 405 on a video is still an error');
});

test('real portal errors are still reported', async () => {
  const layers = await portal(503);
  assert.equal(layers.portal.ok, false);
  assert.equal(layers.portal.status, 503);
});

/* Runs one renewal with a fake token, DNS and server: nothing leaves the PC. */
function renew(t, { dnsError, failure, answer }) {
  const file = path.join(service, 'devmode.js');
  delete require.cache[require.resolve(file)];
  const calls = [];
  const exists = fs.existsSync, read = fs.readFileSync;
  t.mock.method(fs, 'existsSync', (p) => /devmode_enabled$/.test(p) || exists(p));
  t.mock.method(fs, 'readFileSync', (p, ...rest) => (/devmode_enabled$/.test(p) ? 'fake-token' : read(p, ...rest)));
  t.mock.method(dnsx, 'resolve', () => {});
  t.mock.method(dnsx, 'prepare', (opts, cb) => dnsError
    ? cb(new Error('no DoH'))
    : cb(null, Object.assign({}, opts, { hostname: '203.0.113.9', servername: opts.hostname, headers: Object.assign({ Host: opts.hostname }, opts.headers) })));
  t.mock.method(https, 'request', (opts, onResponse) => {
    const req = new EventEmitter();
    const call = { opts, body: '' };
    calls.push(call);
    req.setTimeout = () => {};
    req.write = (data) => { call.body += data; };
    req.end = () => process.nextTick(() => {
      if (failure) return req.emit('error', failure);
      const res = new EventEmitter();
      res.statusCode = 200;
      onResponse(res);
      res.emit('data', Buffer.from(JSON.stringify(answer)));
      res.emit('end');
    });
    return req;
  });
  t.mock.method(global, 'setTimeout', () => 0);
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  const devmode = require(file);
  return new Promise((done) => devmode.checkAndRenew(() => done({ calls, status: devmode.status() })));
}

test('the renewal connects to the address found by the secure DNS', async (t) => {
  const { calls, status } = await renew(t, { answer: { registered: true } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.hostname, '203.0.113.9');
  assert.equal(calls[0].opts.servername, 'lg.pirate.vodka');
  assert.equal(calls[0].opts.headers.Host, 'lg.pirate.vodka');
  assert.equal(calls[0].opts.method, 'POST');
  assert.match(calls[0].body, /^key_hash=[0-9a-f]{64}$/);
  assert.equal(status.registered, true);
});

test('without secure DNS the renewal still tries the system one', async (t) => {
  const { calls, status } = await renew(t, { dnsError: true, answer: { registered: true } });
  assert.equal(calls[0].opts.hostname, 'lg.pirate.vodka');
  assert.equal(status.registered, true);
});

test('a failed renewal always says why, even when Node leaves the message empty', async (t) => {
  const failure = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' });
  const { status } = await renew(t, { failure });
  assert.equal(status.error, 'ECONNREFUSED');
  assert.equal(status.message, 'Error de renovación: ECONNREFUSED');
});

test('an error without message or code still has a text', async (t) => {
  const { status } = await renew(t, { failure: new Error('') });
  assert.equal(status.message, 'Error de renovación: sin conexión con el servidor');
});
