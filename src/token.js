import { randomBytes, randomInt } from 'node:crypto';
import agoraToken from 'agora-token';

const { RtcTokenBuilder, RtcRole } = agoraToken;

export const TOKEN_TTL_SECONDS = 60 * 60;

// 통화 한 번에 쓸 채널 이름과 uid를 정하고, 그 조합에만 유효한 토큰을 만든다.
// 채널 이름을 서버가 정하므로 브라우저가 다른 채널의 토큰을 요청할 수 없다.
export function createCallCredentials({ appId, appCertificate }) {
  const channel = `voice-${randomBytes(8).toString('hex')}`;
  const uid = randomInt(10_000, 2 ** 31);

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
