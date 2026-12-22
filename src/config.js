import { ASR_VENDORS } from './agent.js';

// 필요한 환경 변수를 한곳에서 읽는다. 빠진 값이 있으면 서버를 띄우지 않는다.
export function loadConfig(env = process.env) {
  const required = ['AGORA_APP_ID', 'AGORA_APP_CERTIFICATE', 'CALL_PASSCODE'];
  const missing = required.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`.env에 빠진 값이 있습니다: ${missing.join(', ')}`);
  }

  // agora-token은 형식이 틀린 값을 받으면 오류 대신 빈 토큰을 돌려준다. 여기서 먼저 거른다.
  for (const name of ['AGORA_APP_ID', 'AGORA_APP_CERTIFICATE']) {
    if (!/^[0-9a-f]{32}$/i.test(env[name])) {
      throw new Error(`${name} 형식이 올바르지 않습니다. 32자리 16진수여야 합니다.`);
    }
  }

  // 암호는 HTTP 헤더로 보낸다. 한글과 공백은 헤더에 그대로 담기지 않는다.
  if (!/^[\x21-\x7e]+$/.test(env.CALL_PASSCODE)) {
    throw new Error('CALL_PASSCODE에는 공백 없이 영문, 숫자, 기호만 쓸 수 있습니다.');
  }

  const asrVendor = env.ASR_VENDOR || 'ares';
  if (!ASR_VENDORS.includes(asrVendor)) {
    throw new Error(`ASR_VENDOR는 ${ASR_VENDORS.join(', ')} 중 하나여야 합니다.`);
  }

  const publicUrl = env.PUBLIC_URL?.replace(/\/+$/, '');

  return {
    appId: env.AGORA_APP_ID,
    appCertificate: env.AGORA_APP_CERTIFICATE,
    passcode: env.CALL_PASSCODE,
    port: Number(env.PORT || 3000),
    agoraApiBase: env.AGORA_API_BASE || 'https://agents.api.agora.io',
    asrVendor,
    ttsVoice: env.TTS_VOICE || 'Korean_CalmLady',
    publicUrl,
    openclaw: publicUrl ? loadOpenClawConfig(env, publicUrl) : null,
  };
}

// PUBLIC_URL이 있을 때만 OpenClaw를 연결한다.
function loadOpenClawConfig(env, publicUrl) {
  // Agora는 443 포트의 HTTPS 주소만 부른다.
  const url = URL.parse(publicUrl);
  if (url?.protocol !== 'https:' || url.port) {
    throw new Error('PUBLIC_URL은 포트 번호가 없는 https 주소여야 합니다.');
  }
  if (!env.OPENCLAW_GATEWAY_TOKEN) {
    throw new Error('PUBLIC_URL을 쓰려면 OPENCLAW_GATEWAY_TOKEN이 필요합니다.');
  }
  return {
    gatewayUrl: env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789',
    gatewayToken: env.OPENCLAW_GATEWAY_TOKEN,
    agent: env.OPENCLAW_AGENT || 'default',
    model: env.OPENCLAW_MODEL,
    sessionUser: env.OPENCLAW_SESSION_USER || 'voice',
  };
}
