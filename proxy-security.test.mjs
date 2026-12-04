import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { readIncoming, createLocalGate } from './proxy-security.mjs';

test('proxy limits chunked uploads without Content-Length and accepts a bounded body', async () => {
  const large = new PassThrough(); large.headers = {};
  const rejected = readIncoming(large, 8, 1000);
  large.write(Buffer.alloc(5)); large.write(Buffer.alloc(5));
  await assert.rejects(rejected, error => error.status === 413); large.destroy();
  const small = new PassThrough(); small.headers = {};
  const accepted = readIncoming(small, 8, 1000); small.end('valid');
  assert.equal((await accepted).toString(), 'valid');
});

test('proxy rejects slow uploads with an absolute deadline', async () => {
  const req = new PassThrough(); req.headers = {};
  const result = readIncoming(req, 1024, 15); req.write('partial');
  await assert.rejects(result, error => error.status === 408); req.destroy();
});

test('proxy prechecks declared oversize without reading input', async () => {
  const req = new PassThrough(); req.headers = { 'content-length': '1025' };
  await assert.rejects(readIncoming(req, 1024, 1000), error => error.status === 413);
  req.destroy();
});

test('proxy blocks excessive attempts and recovers after the window, without freeing active work', () => {
  const realNow = Date.now; let now = realNow(); Date.now = () => now;
  try {
    const gate = createLocalGate({ RATE_IP_PER_WINDOW: 2 });
    assert.equal(gate.enter(), 0); assert.equal(gate.enter(), 0); assert.ok(gate.enter() > 0);
    const slot = gate.acquire('generation'); assert.ok(slot.release);
    now += 61000;
    assert.equal(gate.enter(), 0); assert.equal(gate.acquire('generation').retry, 5);
    slot.release(); slot.release();
    const next = gate.acquire('generation'); assert.ok(next.release); next.release();
    for (let i = 0; i < 5; i++) gate.failed();
    assert.ok(gate.enter() > 0);
    const admin = gate.acquire('admin'); assert.ok(admin.release); admin.release();
    now += 61000; assert.equal(gate.enter(), 0);
  } finally { Date.now = realNow; }
});
