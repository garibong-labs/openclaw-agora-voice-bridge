import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import express from 'express';
import { createAdapter } from '../src/adapter.js';

// OpenClaw 게이트웨이를 흉내 낸다. 시험마다 answer가 응답을 정한다.
let answer;
let asked;
let disconnected;
const gateway = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  asked.push({ headers: req.headers, body: JSON.parse(body) });
  res.on('close', () => { if (!res.writableFinished) disconnected.resolve(); });
  answer(res);
});
const sse = (res, ...items) => {
  if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const item of items) res.write(`data: ${typeof item === 'string' ? item : JSON.stringify(item)}\n\n`);
};
const text = (content) => ({ choices: [{ delta: { content } }] });
const ROLE = { choices: [{ delta: { role: 'assistant' } }] };

let server;
let url;
let adapter;
let call;
const logs = [];
const listen = (target) => new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));

before(async () => {
  await listen(gateway);
  adapter = createAdapter({
    gatewayUrl: `http://127.0.0.1:${gateway.address().port}`,
    gatewayToken: 'gateway-secret',
    agent: 'dani',
    model: 'openai/test-model',
    sessionUser: 'voice:test',
  }, { turnTimeoutMs: 300, log: (line) => logs.push(line) });
  const app = express();
  app.post('/llm', express.json(), adapter.handleTurn);
  server = createServer(app);
  await listen(server);
  url = `http://127.0.0.1:${server.address().port}/llm`;
});
after(() => {
  for (const target of [server, gateway]) {
    target.close();
    target.closeAllConnections();
  }
});
beforeEach(() => {
  asked = [];
  logs.length = 0;
  disconnected = Promise.withResolvers();
  call = adapter.openCall();
});
afterEach(() => call.close());

const say = (messages, { key = call.key, signal } = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'openclaw', stream: true, messages }),
    signal,
  });
const user = (content) => ({ role: 'user', content });
const spoken = (body) => body.split('\n')
  .filter((line) => line.startsWith('data: {'))
  .map((line) => JSON.parse(line.slice(6)).choices[0].delta.content ?? '')
  .join('');

test('마지막 답 이후의 말만 보내고, 다듬은 답을 OpenAI 형식으로 돌려준다', async () => {
  answer = (res) => { sse(res, ROLE, text('**네,** '), text('됐어요 ✨'), '[DONE]'); res.end(); };
  const response = await say([
    { role: 'system', content: '무시한다' }, user('안녕'), { role: 'assistant', content: '안녕하세요.' },
    user('어제 하던'), user('작업 어때?'),
  ]);
  const body = await response.text();
  assert.match(response.headers.get('content-type'), /event-stream/);
  assert.equal(spoken(body).trim(), '네, 됐어요');
  assert.match(body, /"finish_reason":"stop"[^\n]*\n\ndata: \[DONE\]\n\n$/);

  const [{ headers, body: sent }] = asked;
  assert.equal(headers.authorization, 'Bearer gateway-secret');
  assert.equal(headers['x-openclaw-model'], 'openai/test-model');
  assert.equal(sent.model, 'openclaw/dani');
  assert.equal(sent.user, 'voice:test');
  assert.deepEqual(sent.messages.slice(1), [user('어제 하던\n작업 어때?')]);
  assert.match(logs[0], /완료/);
});

test('API 키가 틀리거나 통화가 끝났으면 OpenClaw를 부르지 않는다', async () => {
  assert.equal((await say([user('안녕')], { key: 'wrong' })).status, 401);
  call.close();
  assert.equal((await say([user('안녕')])).status, 401);
  assert.equal(asked.length, 0);
});

test('Agora가 연결을 끊으면 OpenClaw 요청도 끊는다', async () => {
  answer = (res) => sse(res, ROLE, text('긴 답이에요. '));
  const abort = new AbortController();
  const response = await say([user('안녕')], { signal: abort.signal });
  assert.equal(response.status, 200);
  await response.body.getReader().read();
  abort.abort();
  await disconnected.promise;
  while (logs.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match(logs[0], /취소/);
});

test('첫 글자를 기다리는 동안 다음 요청이 오면 앞의 요청을 끊는다', async () => {
  answer = (res) => sse(res, ROLE);
  const first = say([user('하나')]).catch(() => 'closed');
  while (asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  answer = (res) => { sse(res, text('둘이요.'), '[DONE]'); res.end(); };
  const second = await (await say([user('하나'), user('둘')])).text();
  await disconnected.promise;
  assert.equal(await first, 'closed');
  assert.equal(spoken(second), '둘이요.');
  assert.deepEqual(call.history().slice(1), [user('하나\n둘'), { role: 'assistant', content: '둘이요.' }]);
});

test('답을 듣지 못한 말은 Agora가 다시 보내지 않아도 다음 질문에 합친다', async () => {
  const waiting = { role: 'assistant', content: '잠시만요.' };
  const requests = [
    [user('어제 하던 작업')],
    [user('어제 하던 작업'), waiting, user('어떻게')],
    [user('어제 하던 작업'), waiting, user('어떻게 됐어?')],
  ];
  answer = (res) => sse(res, ROLE);
  for (const [index, messages] of requests.entries()) {
    if (index === 2) answer = (res) => { sse(res, text('끝났어요.'), '[DONE]'); res.end(); };
    const response = say(messages).catch(() => 'closed');
    while (asked.length <= index) await new Promise((resolve) => setTimeout(resolve, 5));
    if (index === 2) await (await response).text();
  }
  assert.deepEqual(asked.map(({ body }) => body.messages.at(-1).content), [
    '어제 하던 작업', '어제 하던 작업\n어떻게', '어제 하던 작업\n어떻게\n됐어?',
  ]);

  await (await say([user('고마워')])).text();
  assert.equal(asked.at(-1).body.messages.at(-1).content, '고마워');
});

test('여러 번 끊겨도 Agora가 다시 보낸 말을 되풀이하지 않는다', async () => {
  const waiting = { role: 'assistant', content: '잠시만요.' };
  const requests = [
    [user('하나')],
    [user('하나'), waiting, user('둘')],
    [user('하나'), user('둘'), user('셋')],
  ];
  answer = (res) => sse(res, ROLE);
  for (const [index, messages] of requests.entries()) {
    say(messages).catch(() => {});
    while (asked.length <= index) await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(asked.at(-1).body.messages.at(-1).content, '하나\n둘\n셋');
});

test('실패한 말은 다음 질문에 합치지 않는다', async () => {
  answer = (res) => res.writeHead(503).end('{}');
  assert.equal((await say([user('김 대리에게 알림 보내')])).status, 502);

  answer = (res) => { sse(res, text('세 시예요.'), '[DONE]'); res.end(); };
  await (await say([user('김 대리에게 알림 보내'), user('몇 시야?')])).text();
  assert.equal(asked.at(-1).body.messages.at(-1).content, '몇 시야?');
  assert.deepEqual(call.history().slice(1), [
    user('김 대리에게 알림 보내'), user('몇 시야?'), { role: 'assistant', content: '세 시예요.' },
  ]);
});

test('통화를 끝내면 진행 중인 요청을 끊는다', async () => {
  answer = (res) => sse(res, ROLE);
  const pending = say([user('안녕')]).catch(() => 'closed');
  while (asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  call.close();
  await disconnected.promise;
  assert.equal(await pending, 'closed');
});

test('말하기 전에 실패하면 502, 말하던 중이면 받은 데까지 전하고 끝낸다', async () => {
  const failures = [
    (res) => res.writeHead(503).end('{}'),
    (res) => { sse(res, ROLE, { error: { message: 'boom' } }, '[DONE]'); res.end(); },
    (res) => { sse(res, ROLE, '[DONE]'); res.end(); }, // 빈 답
    (res) => sse(res, ROLE), // 시간 초과
  ];
  for (const failure of failures) {
    answer = failure;
    assert.equal((await say([user('안녕')])).status, 502);
  }

  answer = (res) => { sse(res, text('여기까지. '), text('그리고')); res.end(); };
  const body = await (await say([user('안녕')])).text();
  assert.equal(spoken(body), '여기까지. ');
  assert.match(body, /\[DONE\]/);
  assert.match(logs.at(-1), /실패/);
});
