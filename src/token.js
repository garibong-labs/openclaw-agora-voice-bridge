import { randomBytes, randomInt } from 'node:crypto';
import agoraToken from 'agora-token';

const { ConvoAITokenBuilder, RtcTokenBuilder, RtcRole } = agoraToken;

export const TOKEN_TTL_SECONDS = 60 * 60;

// 에이전트가 채널에서 쓰는 uid. 사용자 uid는 10,000부터라 겹치지 않는다.
export const AGENT_UID = 1001;
const MIN_USER_UID = 10_000;

// 통화 한 번에 쓸 채널 이름과 uid를 정하고, 그 조합에만 유효한 토큰을 만든다.
// 채널 이름을 서버가 정하므로 브라우저가 다른 채널의 토큰을 요청할 수 없다.
export function createCallCredentials({ appId, appCertificate }) {
  const channel = `voice-${randomBytes(8).toString('hex')}`;
  const uid = randomInt(MIN_USER_UID, 2 ** 31);

  const token = RtcTokenBuilder.buildTokenWithUid(
    appId,
    appCertificate,
    channel,
    uid,
    RtcRole.PUBLISHER,
    TOKEN_TTL_SECONDS, // 토큰 만료
    TOKEN_TTL_SECONDS, // 권한 만료. 토큰 만료와 같게 둔다.
  );

  return { appId, channel, uid, token, expiresIn: TOKEN_TTL_SECONDS };
}

// REST API 인증과 에이전트의 채널 입장에 함께 쓰는 토큰.
// RTC 토큰과 달리 ConvoAI 권한이 들어 있으므로 브라우저로 보내지 않는다.
export function createAgentToken({ appId, appCertificate }, channel) {
  return ConvoAITokenBuilder.buildToken(
    appId,
    appCertificate,
    channel,
    String(AGENT_UID),
    TOKEN_TTL_SECONDS,
    TOKEN_TTL_SECONDS,
  );
}

// /token이 내준 채널과 uid를 기억해 두고, /start가 그 조합을 한 번만 쓰게 한다.
export function createCallRegistry({ now = Date.now } = {}) {
  const issued = new Map();

  return {
    add({ channel, uid }) {
      for (const [key, call] of issued) {
        if (call.expiresAt <= now()) issued.delete(key);
      }
      issued.set(channel, { uid, expiresAt: now() + TOKEN_TTL_SECONDS * 1000 });
    },
    take({ channel, uid } = {}) {
      const call = issued.get(channel);
      if (!call || call.uid !== uid || call.expiresAt <= now()) return false;
      issued.delete(channel);
      return true;
    },
  };
}
