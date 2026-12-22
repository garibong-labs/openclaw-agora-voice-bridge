const $ = (id) => document.getElementById(id);
const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
const HISTORY_INTERVAL_MS = 2000;

let micTrack = null;
let sessionId = null;
let timers = [];

function log(message) {
  const time = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  $('log').textContent += `${time} ${message}\n`;
}

function setInCall(inCall) {
  for (const id of ['call', 'join', 'join-no-token']) $(id).disabled = inCall;
  $('hangup').disabled = !inCall;
}

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: {
      'x-call-passcode': $('passcode').value,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

client.on('connection-state-change', (current, previous) => {
  log(`연결 상태: ${previous} → ${current}`);
});

client.on('user-joined', (user) => log(`참가자 입장: uid ${user.uid}`));
client.on('user-left', (user) => log(`참가자 퇴장: uid ${user.uid}`));

client.on('user-published', async (user, mediaType) => {
  if (mediaType !== 'audio') return;
  const track = await client.subscribe(user, mediaType);
  track.play();
  log(`uid ${user.uid}의 음성 재생 시작`);
});

async function joinChannel({ useToken }) {
  const { appId, channel, uid, token } = await api('GET', '/token');
  log(`채널 ${channel}, uid ${uid}`);

  const startedAt = performance.now();
  await client.join(appId, channel, useToken ? token : null, uid);
  log(`입장 성공 (${Math.round(performance.now() - startedAt)}ms)`);

  micTrack = await AgoraRTC.createMicrophoneAudioTrack();
  await client.publish(micTrack);
  log('마이크 발행 성공');
  timers.push(setInterval(() => { $('level').value = micTrack.getVolumeLevel(); }, 100));

  return { channel, uid };
}

async function startAgent(target) {
  const startedAt = performance.now();
  const started = await api('POST', '/start', target);
  if (client.connectionState !== 'CONNECTED') {
    // 응답을 기다리는 동안 사용자가 끊었다. 방금 만든 세션도 바로 끝낸다.
    await api('POST', '/stop', { sessionId: started.sessionId });
    return;
  }
  sessionId = started.sessionId;
  log(`에이전트 세션 시작 (${Math.round(performance.now() - startedAt)}ms)`);
  timers.push(setInterval(showHistory, HISTORY_INTERVAL_MS));
}

async function showHistory() {
  // 에이전트가 채널에 들어오기 전에는 조회가 실패한다. 다음 차례에 다시 읽는다.
  const items = await api('GET', `/history/${sessionId}`).catch(() => null);
  if (!items) return;
  const names = { user: '나', assistant: '에이전트' };
  $('history').textContent = items.map((item) => `${names[item.role]}: ${item.content}`).join('\n');
}

async function hangUp() {
  timers.forEach(clearInterval);
  timers = [];
  $('level').value = 0;
  micTrack?.close();
  micTrack = null;

  const endedSession = sessionId;
  sessionId = null;
  await client.leave();
  if (endedSession) {
    await api('POST', '/stop', { sessionId: endedSession })
      .then(() => log('에이전트 세션 종료'))
      .catch((error) => log(`세션 종료 실패: ${error.message}`));
  }
  setInCall(false);
}

async function run(steps) {
  setInCall(true);
  try {
    await steps();
  } catch (error) {
    log(`실패: ${error.code ?? error.name} ${error.message}`);
    await hangUp();
  }
}

$('call').addEventListener('click', () => run(async () => {
  $('history').textContent = '';
  await startAgent(await joinChannel({ useToken: true }));
}));
$('join').addEventListener('click', () => run(() => joinChannel({ useToken: true })));
$('join-no-token').addEventListener('click', () => run(() => joinChannel({ useToken: false })));
$('hangup').addEventListener('click', hangUp);
