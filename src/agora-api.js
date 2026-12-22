import { createAgentToken } from './token.js';
import { MAX_DURATION_MS, buildSessionRequest } from './agent.js';

const TIMEOUT_MS = 20_000;
const ALREADY_ENDED = ['TaskNotFound', 'TaskNotRunning', 'TaskConflict'];

export const isSessionId = (value) => typeof value === 'string' && /^[0-9a-z]{32}$/i.test(value);

export class AgoraApiError extends Error {
  constructor(status, reason, detail) {
    super(`${reason}: ${detail}`);
    this.status = status;
    this.reason = reason;
  }
}

export function createAgoraApi(config) {
  const sessionsUrl = `${config.agoraApiBase}/v1/projects/${config.appId}/sessions`;

  async function request(method, path, { token, body }) {
    const response = await fetch(`${sessionsUrl}${path}`, {
      method,
      headers: {
        Authorization: `agora token="${token}"`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new AgoraApiError(response.status, result?.reason ?? 'Unknown', result?.detail ?? '');
    }
    if (!result) throw new AgoraApiError(response.status, 'UnreadableResponse', '응답 본문을 읽지 못했습니다.');
    return result;
  }

  return {
    async startSession({ channel, uid, adapter }) {
      const agentToken = createAgentToken(config, channel);
      const session = await request('POST', '/ephemeral', {
        token: agentToken,
        body: buildSessionRequest(config, { channel, uid, agentToken, adapter }),
      });
      if (!isSessionId(session.agent_session_id)) {
        throw new AgoraApiError(201, 'InvalidSessionId', '응답의 agent_session_id를 쓸 수 없습니다.');
      }
      return {
        sessionId: session.agent_session_id,
        status: session.status,
        maxDurationMs: MAX_DURATION_MS,
      };
    },

    // 종료와 기록 조회에는 채널이 필요 없지만 토큰 생성 함수는 채널 이름을 요구한다.
    async stopSession(sessionId) {
      try {
        const session = await request('POST', `/${sessionId}:stop`, {
          token: createAgentToken(config, 'control'),
        });
        return { status: session.status };
      } catch (error) {
        // 이미 끝났거나 끝나는 중이면 원하던 상태다.
        if (ALREADY_ENDED.includes(error.reason)) return { status: 'stopped' };
        throw error;
      }
    },

    async readHistory(sessionId) {
      const history = await request('GET', `/${sessionId}/history`, {
        token: createAgentToken(config, 'control'),
      });
      return history.items.map(({ role, content }) => ({ role, content }));
    },
  };
}
