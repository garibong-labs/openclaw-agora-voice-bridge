// 통화 한 번의 시작부터 끝까지를 맡는다. 화면은 모른다.
// 통화마다 새로 만들기 때문에, 늦게 도착한 응답이 다음 통화에 섞이지 않는다.

const HISTORY_INTERVAL_MS = 2_000;
// 마이크 발행과 /start 응답을 각각 기다리는 시간. 브릿지 서버가 Agora 응답을 기다리는 20초보다 길게 둔다.
const START_TIMEOUT_MS = 30_000;
const AGENT_AUDIO_TIMEOUT_MS = 30_000;

class CallEnded extends Error {}

export function createCall({
  AgoraRTC,
  api,
  onLog = () => {},
  onHistory = () => {},
  onEnd = () => {},
  historyIntervalMs = HISTORY_INTERVAL_MS,
  startTimeoutMs = START_TIMEOUT_MS,
  agentAudioTimeoutMs = AGENT_AUDIO_TIMEOUT_MS,
}) {
  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  const abort = new AbortController();
  let ended = false;
  let joined = false;
  let agentAudioTimer = null;
  let deadlineTimer = null;
  let agentAudioUid = null;
  let agentTrack = null;
  let audioAttempt = 0;
  let micTrack = null;
  let sessionId = null;

  // 기다리는 동안 통화가 끝났으면 방금 얻은 자원을 돌려주고 멈춘다.
  async function unlessEnded(promise, release = () => {}) {
    const value = await promise;
    if (ended) {
      await release(value);
      throw new CallEnded();
    }
    return value;
  }

  function stopSession(id) {
    return api('POST', '/stop', { body: { sessionId: id } })
      .then(() => onLog('에이전트 세션 종료'))
      .catch((error) => onLog(`세션 종료 실패: ${error.message}`));
  }

  // 여러 번 불러도 한 번만 정리한다.
  async function end(reason) {
    if (ended) return;
    ended = true;
    if (reason) onLog(reason);
    abort.abort();
    clearTimeout(agentAudioTimer);
    clearTimeout(deadlineTimer);
    micTrack?.close();
    onEnd();
    await Promise.all([
      client.leave().catch(() => {}),
      sessionId && stopSession(sessionId),
    ]);
  }

  client.on('connection-state-change', (current, previous) => {
    onLog(`연결 상태: ${previous} → ${current}`);
    // 입장하다 실패한 경우는 join이 오류로 알린다. 여기서는 통화 중에 끊긴 경우만 다룬다.
    if (joined && current === 'DISCONNECTED') end('연결이 끊겨 통화를 마칩니다.');
  });
  client.on('user-joined', (user) => onLog(`에이전트 입장: uid ${user.uid}`));
  client.on('user-left', () => end('에이전트가 나가서 통화를 마칩니다.'));
  client.on('user-published', async (user, mediaType) => {
    if (mediaType !== 'audio') return;
    // 구독하는 사이에 음성이 끊기거나 새로 발행되면 이 시도의 결과는 버린다.
    const attempt = ++audioAttempt;
    try {
      const track = await client.subscribe(user, mediaType);
      if (ended || attempt !== audioAttempt) return;
      agentAudioUid = user.uid;
      agentTrack = track;
      track.play();
      waitForAgentAudio();
      onLog('에이전트 음성 재생 시작');
    } catch (error) {
      if (attempt !== audioAttempt) return;
      // 같은 트랙의 user-published는 다시 오지 않는다. 듣지 못하는 통화를 이어 가지 않고 끝낸다.
      end(`에이전트 음성을 받지 못해 통화를 마칩니다: ${error.message}`);
    }
  });

  client.on('user-unpublished', (user, mediaType) => {
    if (mediaType !== 'audio' || ended) return;
    audioAttempt += 1;
    agentAudioUid = null;
    agentTrack = null;
    onLog('에이전트 음성 중단. 다시 시작되기를 기다립니다.');
    waitForAgentAudio();
  });

  // 구독에 성공해도 음성 데이터가 오지 않을 수 있다. 제한 시간이 지났을 때 받은 패킷이 있는지로 판단한다.
  const receivesAgentAudio = () =>
    agentAudioUid !== null && client.getRemoteAudioStats()[agentAudioUid]?.receivePackets > 0;

  function waitForAgentAudio() {
    clearTimeout(agentAudioTimer);
    agentAudioTimer = setTimeout(() => {
      if (!receivesAgentAudio()) end('에이전트 음성이 들리지 않아 통화를 마칩니다.');
    }, agentAudioTimeoutMs);
  }

  // 지금 단계가 끝나야 하는 시각을 정한다. 다음 단계에서 다시 부르면 앞의 것은 취소된다.
  function setDeadline(ms, reason) {
    clearTimeout(deadlineTimer);
    deadlineTimer = setTimeout(() => end(reason), ms);
  }

  async function joinChannel(useToken) {
    const { appId, channel, uid, token } = await unlessEnded(
      api('GET', '/token', { signal: abort.signal }),
    );
    onLog(`채널 ${channel}, uid ${uid}`);

    const startedAt = performance.now();
    await unlessEnded(client.join(appId, channel, useToken ? token : null, uid), () => client.leave());
    joined = true;
    onLog(`입장 성공 (${Math.round(performance.now() - startedAt)}ms)`);

    micTrack = await unlessEnded(AgoraRTC.createMicrophoneAudioTrack(), (track) => track.close());
    // 마이크를 뽑거나 권한을 거두면 RTC 연결은 그대로인 채 트랙만 끝난다.
    micTrack.on('track-ended', () => end('마이크 입력이 끊겨 통화를 마칩니다.'));
    // 재연결 중이면 publish가 연결을 기다리며 끝나지 않을 수 있다. 그동안 마이크는 켜져 있다.
    setDeadline(startTimeoutMs, '마이크를 채널에 연결하지 못해 통화를 마칩니다.');
    await unlessEnded(client.publish(micTrack));
    clearTimeout(deadlineTimer);
    onLog('마이크 발행 성공');
    return { channel, uid };
  }

  async function startAgent(target) {
    const startedAt = performance.now();
    // 응답이 오지 않는 경우도 잡도록 요청을 보내기 전에 잰다.
    setDeadline(startTimeoutMs, '에이전트 시작 응답이 없어 통화를 마칩니다.');
    waitForAgentAudio();
    // 이 요청은 취소하지 않는다. 취소하면 이미 만들어진 세션의 ID를 받지 못해 끝낼 수 없다.
    const started = await unlessEnded(
      api('POST', '/start', { body: target }),
      (late) => stopSession(late.sessionId),
    );
    sessionId = started.sessionId;
    // 연결이 불안하면 에이전트의 퇴장을 놓칠 수 있다. 세션의 최대 길이를 브라우저에서도 잰다.
    setDeadline(
      started.maxDurationMs - (performance.now() - startedAt),
      '최대 통화 시간이 지나 통화를 마칩니다.',
    );
    onLog(`에이전트 세션 시작 (${Math.round(performance.now() - startedAt)}ms)`);

    pollHistory();
  }

  // 앞선 조회가 끝난 뒤에 다음 조회를 시작하므로 응답 순서가 뒤바뀌지 않는다.
  async function pollHistory() {
    while (!ended) {
      // 에이전트가 들어오기 전에는 조회가 실패한다. 다음 차례에 다시 읽는다.
      const items = await api('GET', `/history/${sessionId}`, { signal: abort.signal }).catch(() => null);
      if (ended) return;
      if (items) onHistory(items);
      await new Promise((resolve) => setTimeout(resolve, historyIntervalMs));
    }
  }

  return {
    async start({ useToken = true, withAgent = true } = {}) {
      try {
        const target = await joinChannel(useToken);
        if (withAgent) await startAgent(target);
      } catch (error) {
        // 통화를 끊은 뒤에 난 오류는 끊은 결과이므로 알리지 않는다.
        if (!ended) await end(`실패: ${error.code ?? error.name} ${error.message}`);
      }
    },
    end,
    micLevel: () => (ended ? 0 : micTrack?.getVolumeLevel() ?? 0),
    agentLevel: () => (ended ? 0 : agentTrack?.getVolumeLevel() ?? 0),
  };
}
