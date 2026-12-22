import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const { AccessToken2 } = createRequire(import.meta.url)('agora-token/src/AccessToken2.js');
const SESSION_ID = 'a42al97tw77hv93ja98dm74fk56lw97x';
const PASSCODE = 'test-passcode';

// Agora REST API를 흉내 내는 서버. 받은 요청을 기록하고 정해 둔 응답을 돌려준다.
let received;
let reply;
const agora = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  received = {
    method: req.method,
    path: req.url,
    authorization: req.headers.authorization,
    body: body && JSON.parse(body),
  };
  const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
  res.writeHead(reply.status, { 'Content-Type': 'application/json' }).end(text);
});

let server;
let base;
const listen = (target) => new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));

before(async () => {
  await listen(agora);
  const config = loadConfig({
    AGORA_APP_ID: 'a'.repeat(32),
    AGORA_APP_CERTIFICATE: 'b'.repeat(32),
    CALL_PASSCODE: PASSCODE,
    AGORA_API_BASE: `http://127.0.0.1:${agora.address().port}`,
  });
  server = createApp(config).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  agora.close();
});
beforeEach(() => { received = null; });

const call = (method, path, body, passcode = PASSCODE) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'x-call-passcode': passcode, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });

test('/start는 같은 토큰으로 인증하고 에이전트를 채널에 넣는다', async () => {
  const target = await (await call('GET', '/token')).json();
  reply = { status: 201, body: { agent_session_id: SESSION_ID, status: 'starting' } };
  const response = await call('POST', '/start', { channel: target.channel, uid: target.uid });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    sessionId: SESSION_ID,
    status: 'starting',
    maxDurationMs: received.body.lifecycle.max_duration_ms,
  });
  assert.equal(received.method, 'POST');
  assert.equal(received.path, `/v1/projects/${'a'.repeat(32)}/sessions/ephemeral`);

  const { transport } = received.body;
  assert.equal(received.authorization, `agora token="${transport.token}"`);
  assert.equal(transport.channel, target.channel);
  assert.deepEqual(transport.subscribe_uids, [String(target.uid)]);

  const parsed = new AccessToken2('', '', 0, 0);
  parsed.from_string(transport.token);
  const rtc = Object.values(parsed.services).find((service) => service.__channel_name);
  assert.equal(rtc.__channel_name.toString(), transport.channel);
  assert.equal(rtc.__uid.toString(), transport.uid);
});

test('/start는 /token이 내주지 않은 채널과 uid를 거절한다', async () => {
  const { channel, uid } = await (await call('GET', '/token')).json();
  const rejected = [
    {},
    { channel: 'voice-0123456789abcdef', uid: 12_000 }, // 형식만 맞는 값
    { channel, uid: uid + 1 },
  ];
  for (const target of rejected) {
    assert.equal((await call('POST', '/start', target)).status, 400);
  }
  assert.equal(received, null);
});

test('발급한 채널은 한 번만 쓸 수 있다', async () => {
  const { channel, uid } = await (await call('GET', '/token')).json();
  reply = { status: 201, body: { agent_session_id: SESSION_ID, status: 'starting' } };
  assert.equal((await call('POST', '/start', { channel, uid })).status, 201);
  assert.equal((await call('POST', '/start', { channel, uid })).status, 400);
});

test('성공 응답이라도 읽을 수 없거나 쓸 수 있는 세션 ID가 없으면 오류로 다룬다', async () => {
  for (const body of ['{"agent_session_id": "a42', {}, { agent_session_id: 'bad-id' }]) {
    const { channel, uid } = await (await call('GET', '/token')).json();
    reply = { status: 201, body };
    assert.equal((await call('POST', '/start', { channel, uid })).status, 502);
  }
});

test('이미 끝난 세션을 끝내도 오류가 아니다', async () => {
  reply = { status: 409, body: { reason: 'TaskNotRunning', detail: 'ended' } };
  const response = await call('POST', '/stop', { sessionId: SESSION_ID });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'stopped' });
});

test('암호 없이는 세션을 시작하거나 끝낼 수 없다', async () => {
  assert.equal((await call('POST', '/start', {}, '')).status, 401);
  assert.equal((await call('POST', '/stop', { sessionId: SESSION_ID }, '')).status, 401);
  assert.equal((await call('GET', `/history/${SESSION_ID}`, undefined, '')).status, 401);
  assert.equal(received, null);
});

test('/stop은 세션 종료를 요청한다', async () => {
  reply = { status: 200, body: { agent_session_id: SESSION_ID, status: 'stopping' } };
  const response = await call('POST', '/stop', { sessionId: SESSION_ID });
  assert.equal(response.status, 200);
  assert.ok(received.path.endsWith(`/sessions/${SESSION_ID}:stop`));
});

test('/history는 역할과 문장만 돌려준다', async () => {
  reply = { status: 200, body: { items: [{ role: 'user', content: '안녕', turn_id: 1 }] } };
  const response = await call('GET', `/history/${SESSION_ID}`);
  assert.deepEqual(await response.json(), [{ role: 'user', content: '안녕' }]);
});

test('Agora API 오류의 이유를 그대로 전한다', async () => {
  reply = { status: 403, body: { reason: 'InvalidPermission', detail: 'no convoai service' } };
  const response = await call('POST', '/stop', { sessionId: SESSION_ID });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /403 InvalidPermission/);
});
