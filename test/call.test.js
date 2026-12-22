import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createCall } from '../public/call.js';

const CREDENTIALS = { appId: 'app', channel: 'voice-0123456789abcdef', uid: 20_000, token: 't' };

// 응답 시점을 시험에서 정할 수 있는 가짜 RTC와 API로 통화를 만든다.
function setup({ responses = {}, subscribe, publish, receivePackets = 1, maxDurationMs = 1_000, ...options } = {}) {
  const handlers = {};
  const micHandlers = {};
  const calls = [];
  const seen = { histories: [], ends: 0, micClosed: 0, published: 0, left: 0 };
  const client = {
    on: (name, handler) => { handlers[name] = handler; },
    join: async () => { calls.push('join'); },
    subscribe: subscribe ?? (async () => ({ play() {} })),
    publish: publish ?? (async () => { seen.published += 1; }),
    getRemoteAudioStats: () => ({ 1001: { receivePackets } }),
    leave: async () => { seen.left += 1; },
  };
  const call = createCall({
    AgoraRTC: {
      createClient: () => client,
      createMicrophoneAudioTrack: async () => ({
        on: (name, handler) => { micHandlers[name] = handler; },
        getVolumeLevel: () => 0.5,
        close: () => { seen.micClosed += 1; },
      }),
    },
    api: async (method, path, { body } = {}) => {
      calls.push(`${method} ${path}${body?.sessionId ? ` ${body.sessionId}` : ''}`);
      if (responses[path]) return responses[path]();
      if (path === '/token') return CREDENTIALS;
      if (path === '/start') return { sessionId: 's1', maxDurationMs };
      return path.startsWith('/history') ? [] : {};
    },
    onHistory: (items) => seen.histories.push(items),
    onEnd: () => { seen.ends += 1; },
    historyIntervalMs: 5,
    agentAudioTimeoutMs: 1_000,
    ...options,
  });
  return { call, calls, seen, emit: (name, ...args) => handlers[name](...args), emitMic: (name) => micHandlers[name]() };
}

test('토큰을 기다리는 동안 끊으면 채널에 들어가지 않는다', async () => {
  const token = Promise.withResolvers();
  const { call, calls, seen } = setup({ responses: { '/token': () => token.promise } });
  const started = call.start();
  await call.end();
  token.resolve(CREDENTIALS);
  await started;
  assert.deepEqual(calls, ['GET /token']);
  assert.equal(seen.published, 0);
});

test('/start를 기다리는 동안 끊으면 늦게 온 세션을 끝낸다', async () => {
  const start = Promise.withResolvers();
  const { call, calls, seen } = setup({ responses: { '/start': () => start.promise } });
  const started = call.start();
  await sleep(5);
  await call.end();
  start.resolve({ sessionId: 'late' });
  await started;
  assert.ok(calls.includes('POST /stop late'));
  assert.equal(seen.micClosed, 1);
  assert.ok(!calls.some((entry) => entry.startsWith('GET /history')));
});

test('에이전트 소리의 크기를 받은 트랙에서 읽고, 통화가 끝나면 0으로 돌린다', async () => {
  const { call, emit } = setup({ subscribe: async () => ({ play() {}, getVolumeLevel: () => 0.7 }) });
  await call.start();
  assert.equal(call.agentLevel(), 0);
  emit('user-published', { uid: 1001 }, 'audio');
  await sleep(5);
  assert.equal(call.agentLevel(), 0.7);
  await call.end();
  assert.equal(call.agentLevel(), 0);
});

test('에이전트가 나가면 마이크를 닫고 한 번만 정리한다', async () => {
  const { call, calls, seen, emit } = setup();
  await call.start();
  emit('user-joined', { uid: 1001 });
  emit('user-left', { uid: 1001 });
  emit('connection-state-change', 'DISCONNECTED', 'CONNECTED');
  await call.end();
  await sleep(0);
  assert.equal(seen.micClosed, 1);
  assert.equal(seen.ends, 1);
  assert.equal(calls.filter((entry) => entry === 'POST /stop s1').length, 1);
  assert.equal(call.micLevel(), 0);
});

test('에이전트가 제때 들어오지 않으면 통화를 마친다', async () => {
  const { call, calls, seen } = setup({ agentAudioTimeoutMs: 10 });
  await call.start();
  await sleep(30);
  assert.equal(seen.ends, 1);
  assert.ok(calls.includes('POST /stop s1'));
});

test('끊은 뒤 도착한 대화 기록은 버린다', async () => {
  const history = Promise.withResolvers();
  const { call, seen } = setup({ responses: { '/history/s1': () => history.promise } });
  await call.start();
  await call.end();
  history.resolve([{ role: 'user', content: '이전 통화' }]);
  await sleep(10);
  assert.deepEqual(seen.histories, []);
});

test('대화 기록은 앞선 조회가 끝나야 다시 읽는다', async () => {
  const history = Promise.withResolvers();
  const { call, calls } = setup({ responses: { '/history/s1': () => history.promise } });
  await call.start();
  await sleep(30);
  assert.equal(calls.filter((entry) => entry === 'GET /history/s1').length, 1);
  history.resolve([]);
  await call.end();
});

test('채널 입장이 거절되면 이유를 남기고 정리한다', async () => {
  const logs = [];
  const { call, seen } = setup({
    onLog: (message) => logs.push(message),
    responses: { '/token': () => { throw Object.assign(new Error('denied'), { code: 'NO_TOKEN' }); } },
  });
  await call.start({ withAgent: false });
  assert.equal(seen.ends, 1);
  assert.ok(logs.some((message) => message.includes('NO_TOKEN denied')));
});

test('/start 응답이 오지 않아도 제한 시간이 지나면 마이크를 닫는다', async () => {
  const start = Promise.withResolvers();
  const { call, calls, seen, emit } = setup({
    startTimeoutMs: 10,
    responses: { '/start': () => start.promise },
  });
  const started = call.start();
  await sleep(5);
  await emit('user-published', { uid: 1001 }, 'audio'); // 음성이 먼저 와도 제한은 그대로다.
  await sleep(30);
  assert.equal(seen.micClosed, 1);
  assert.equal(seen.ends, 1);
  start.resolve({ sessionId: 'late' });
  await started;
  assert.ok(calls.includes('POST /stop late'));
});

test('마이크 트랙이 끊기면 통화를 마친다', async () => {
  const { call, calls, seen, emit, emitMic } = setup();
  await call.start();
  emit('user-joined', { uid: 1001 });
  emitMic('track-ended');
  await sleep(0);
  assert.equal(seen.ends, 1);
  assert.ok(calls.includes('POST /stop s1'));
});

test('에이전트 음성을 구독하지 못하면 통화를 마친다', async () => {
  const { call, calls, seen, emit } = setup({
    subscribe: async () => { throw new Error('subscribe failed'); },
  });
  await call.start();
  emit('user-joined', { uid: 1001 });
  await emit('user-published', { uid: 1001 }, 'audio');
  await sleep(0);
  assert.equal(seen.micClosed, 1);
  assert.ok(calls.includes('POST /stop s1'));
});

test('에이전트가 들어와도 음성이 없으면 통화를 마친다', async () => {
  const { call, seen, emit } = setup({ agentAudioTimeoutMs: 20 });
  await call.start();
  emit('user-joined', { uid: 1001 });
  await sleep(50);
  assert.equal(seen.ends, 1);
});

test('음성이 잠깐 끊겼다 돌아오면 통화를 잇고, 돌아오지 않으면 마친다', async () => {
  const { call, seen, emit } = setup({ agentAudioTimeoutMs: 40 });
  await call.start();
  await emit('user-published', { uid: 1001 }, 'audio');
  emit('user-unpublished', { uid: 1001 }, 'audio');
  await emit('user-published', { uid: 1001 }, 'audio');
  await sleep(80);
  assert.equal(seen.ends, 0);

  emit('user-unpublished', { uid: 1001 }, 'audio');
  await sleep(80);
  assert.equal(seen.ends, 1);
});

test('RTC 이벤트가 없어도 최대 통화 시간이 지나면 마이크를 닫는다', async () => {
  const { call, calls, seen, emit } = setup({ maxDurationMs: 30 });
  await call.start();
  await emit('user-published', { uid: 1001 }, 'audio');
  await sleep(60);
  assert.equal(seen.micClosed, 1);
  assert.ok(calls.includes('POST /stop s1'));
});

test('구독하는 사이에 음성이 끊기면 제한 시간을 유지한다', async () => {
  const subscribed = Promise.withResolvers();
  const { call, seen, emit } = setup({ agentAudioTimeoutMs: 30, subscribe: () => subscribed.promise });
  const agent = { uid: 1001 };
  await call.start();
  const published = emit('user-published', agent, 'audio');
  emit('user-unpublished', agent, 'audio');
  subscribed.resolve({ play() {} });
  await published;
  await sleep(60);
  assert.equal(seen.ends, 1);
});

test('새로 발행된 음성이 있으면 이전 구독의 실패는 무시한다', async () => {
  const first = Promise.withResolvers();
  const attempts = [() => first.promise, async () => ({ play() {} })];
  const { call, seen, emit } = setup({ subscribe: () => attempts.shift()() });
  const agent = { uid: 1001 };
  await call.start();
  const published = emit('user-published', agent, 'audio');
  emit('user-unpublished', agent, 'audio');
  await emit('user-published', agent, 'audio');
  first.reject(new Error('superseded'));
  await published;
  assert.equal(seen.ends, 0);
  await call.end();
});

test('최대 통화 시간은 /start를 보낸 때부터 잰다', async () => {
  const start = Promise.withResolvers();
  const { call, seen, emit } = setup({ responses: { '/start': () => start.promise } });
  const started = call.start();
  await sleep(60);
  start.resolve({ sessionId: 's1', maxDurationMs: 80 });
  await started;
  await emit('user-published', { uid: 1001 }, 'audio');
  await sleep(50);
  assert.equal(seen.ends, 1);
});

test('구독에 성공해도 음성 데이터가 오지 않으면 통화를 마친다', async () => {
  const { call, seen, emit } = setup({ agentAudioTimeoutMs: 20, receivePackets: 0 });
  await call.start();
  await emit('user-published', { uid: 1001 }, 'audio');
  await sleep(50);
  assert.equal(seen.ends, 1);
});

test('마이크 발행이 끝나지 않으면 제한 시간 뒤에 마이크를 닫는다', async () => {
  const pending = Promise.withResolvers();
  const { call, calls, seen } = setup({ startTimeoutMs: 10, publish: () => pending.promise });
  const started = call.start();
  await sleep(30);
  assert.equal(seen.micClosed, 1);
  pending.resolve();
  await started;
  assert.ok(!calls.includes('POST /start'));
});
