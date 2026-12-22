import { createCall } from './call.js';

const $ = (id) => document.getElementById(id);
let call = null;
let agentHeard = false;

function log(message) {
  const time = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  $('log').textContent += `${time} ${message}\n`;
}

function setInCall(inCall) {
  for (const id of ['call', 'join', 'join-no-token']) $(id).disabled = inCall;
  $('hangup').disabled = !inCall;
}

// 통화를 시작할 때의 암호를 끝까지 쓴다. 도중에 입력란을 고쳐도 세션을 끝낼 수 있다.
function createApi(passcode) {
  return async (method, path, { body, signal } = {}) => {
    const response = await fetch(path, {
      method,
      headers: {
        'x-call-passcode': passcode,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  };
}

function showHistory(items) {
  const names = { user: '나', assistant: '에이전트' };
  $('history').textContent = items.map((item) => `${names[item.role]}: ${item.content}`).join('\n');
}

function begin(options) {
  $('history').textContent = '';
  agentHeard = false;
  try {
    call = createCall({
      AgoraRTC: window.AgoraRTC,
      api: createApi($('passcode').value),
      onLog: log,
      onHistory: showHistory,
      onEnd: () => {
        call = null;
        setInCall(false);
      },
    });
  } catch (error) {
    log(`Agora Web SDK를 준비하지 못했습니다: ${error.message}`);
    return;
  }
  setInCall(true);
  call.start(options);
}

window.AgoraRTC?.on('autoplay-failed', () => {
  log('브라우저가 소리 재생을 막았습니다. 화면을 한 번 클릭하면 들립니다.');
});

setInterval(() => {
  $('level').value = call?.micLevel() ?? 0;
  const agentLevel = call?.agentLevel() ?? 0;
  $('agent-level').value = agentLevel;
  // 재생을 시작해도 받은 음성이 무음일 수 있다. 실제로 소리가 담겨 왔는지 한 번만 남긴다.
  if (!agentHeard && agentLevel > 0.05) {
    agentHeard = true;
    log('에이전트 소리 감지');
  }
}, 100);

$('call').addEventListener('click', () => begin());
$('join').addEventListener('click', () => begin({ withAgent: false }));
$('join-no-token').addEventListener('click', () => begin({ withAgent: false, useToken: false }));
$('hangup').addEventListener('click', () => call?.end('통화를 끊었습니다.'));
