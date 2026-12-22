import { createCall } from './call.js';

const $ = (id) => document.getElementById(id);
let call = null;

function log(message) {
  const time = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  $('log').textContent += `${time} ${message}\n`;
}

function setInCall(inCall) {
  for (const id of ['call', 'join', 'join-no-token']) $(id).disabled = inCall;
  $('hangup').disabled = !inCall;
}

async function api(method, path, { body, signal } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      'x-call-passcode': $('passcode').value,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function showHistory(items) {
  const names = { user: '나', assistant: '에이전트' };
  $('history').textContent = items.map((item) => `${names[item.role]}: ${item.content}`).join('\n');
}

function begin(options) {
  $('history').textContent = '';
  setInCall(true);
  call = createCall({
    AgoraRTC,
    api,
    onLog: log,
    onHistory: showHistory,
    onEnd: () => {
      call = null;
      setInCall(false);
    },
  });
  call.start(options);
}

setInterval(() => { $('level').value = call?.micLevel() ?? 0; }, 100);

$('call').addEventListener('click', () => begin());
$('join').addEventListener('click', () => begin({ withAgent: false }));
$('join-no-token').addEventListener('click', () => begin({ withAgent: false, useToken: false }));
$('hangup').addEventListener('click', () => call?.end('통화를 끊었습니다.'));
