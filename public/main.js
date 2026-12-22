const $ = (id) => document.getElementById(id);
const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });

let micTrack = null;
let levelTimer = null;

function log(message) {
  const time = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  $('log').textContent += `${time} ${message}\n`;
}

function setInCall(inCall) {
  $('join').disabled = inCall;
  $('join-no-token').disabled = inCall;
  $('leave').disabled = !inCall;
}

client.on('connection-state-change', (current, previous) => {
  log(`연결 상태: ${previous} → ${current}`);
});

async function fetchCredentials() {
  const response = await fetch('/token', {
    headers: { 'x-call-passcode': $('passcode').value },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

async function join({ useToken }) {
  setInCall(true);
  try {
    const { appId, channel, uid, token } = await fetchCredentials();
    log(`채널 ${channel}, uid ${uid}`);

    const startedAt = performance.now();
    await client.join(appId, channel, useToken ? token : null, uid);
    log(`입장 성공 (${Math.round(performance.now() - startedAt)}ms)`);

    micTrack = await AgoraRTC.createMicrophoneAudioTrack();
    await client.publish(micTrack);
    log('마이크 발행 성공');
    levelTimer = setInterval(() => { $('level').value = micTrack.getVolumeLevel(); }, 100);
  } catch (error) {
    log(`실패: ${error.code ?? error.name} ${error.message}`);
    await leave();
  }
}

async function leave() {
  clearInterval(levelTimer);
  $('level').value = 0;
  micTrack?.close();
  micTrack = null;
  await client.leave();
  setInCall(false);
}

$('join').addEventListener('click', () => join({ useToken: true }));
$('join-no-token').addEventListener('click', () => join({ useToken: false }));
$('leave').addEventListener('click', leave);
