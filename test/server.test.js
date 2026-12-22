import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const { AccessToken2 } = createRequire(import.meta.url)('agora-token/src/AccessToken2.js');

// 실제 프로젝트 값이 아닌 시험용 값
const env = {
  AGORA_APP_ID: 'a'.repeat(32),
  AGORA_APP_CERTIFICATE: 'b'.repeat(32),
  CALL_PASSCODE: 'test-passcode',
};

let server;
let base;

before(async () => {
  server = createApp(loadConfig(env)).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const getToken = (passcode) =>
  fetch(`${base}/token`, { headers: passcode ? { 'x-call-passcode': passcode } : {} });

test('암호가 없거나 틀리면 토큰을 주지 않는다', async () => {
  assert.equal((await getToken()).status, 401);
  assert.equal((await getToken('wrong')).status, 401);
});

test('발급한 토큰은 응답의 채널과 uid에 묶여 있다', async () => {
  const response = await getToken(env.CALL_PASSCODE);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const body = await response.json();
  const parsed = new AccessToken2('', '', 0, 0);
  assert.equal(parsed.from_string(body.token), true);

  const [rtc] = Object.values(parsed.services);
  assert.equal(parsed.appId.toString(), env.AGORA_APP_ID);
  assert.equal(parsed.expire, body.expiresIn);
  assert.equal(rtc.__channel_name.toString(), body.channel);
  assert.equal(rtc.__uid.toString(), String(body.uid));
});

test('통화마다 채널이 다르다', async () => {
  const [a, b] = await Promise.all(
    [1, 2].map(async () => (await getToken(env.CALL_PASSCODE)).json()),
  );
  assert.notEqual(a.channel, b.channel);
});

test('응답 어디에도 App Certificate가 없다', async () => {
  const text = await (await getToken(env.CALL_PASSCODE)).text();
  assert.ok(!text.includes(env.AGORA_APP_CERTIFICATE));
});

test('시험 페이지와 Web SDK를 내려준다', async () => {
  assert.equal((await fetch(`${base}/`)).status, 200);
  const sdk = await fetch(`${base}/vendor/agora-rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
  // 본문을 끝까지 읽어야 연결이 닫히고 server.close()가 끝난다.
  assert.ok((await sdk.arrayBuffer()).byteLength > 0);
});

test('빠지거나 형식이 틀린 환경 변수는 시작 전에 알린다', () => {
  assert.throws(() => loadConfig({ ...env, CALL_PASSCODE: '' }), /CALL_PASSCODE/);
  assert.throws(() => loadConfig({ ...env, AGORA_APP_ID: 'nope' }), /AGORA_APP_ID/);
  for (const passcode of ['통화암호', ' padded ']) {
    assert.throws(() => loadConfig({ ...env, CALL_PASSCODE: passcode }), /CALL_PASSCODE/);
  }
  const openclaw = { ...env, PUBLIC_URL: 'https://voice.example.ts.net', OPENCLAW_GATEWAY_TOKEN: 'g' };
  assert.equal(loadConfig(env).openclaw, null);
  assert.equal(loadConfig(openclaw).openclaw.agent, 'default');
  assert.throws(() => loadConfig({ ...openclaw, OPENCLAW_GATEWAY_TOKEN: '' }), /OPENCLAW_GATEWAY_TOKEN/);
  for (const PUBLIC_URL of ['http://voice.example.ts.net', 'https://voice.example.ts.net:8443', 'voice']) {
    assert.throws(() => loadConfig({ ...openclaw, PUBLIC_URL }), /PUBLIC_URL/);
  }
});
