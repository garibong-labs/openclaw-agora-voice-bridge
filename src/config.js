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

  return {
    appId: env.AGORA_APP_ID,
    appCertificate: env.AGORA_APP_CERTIFICATE,
    passcode: env.CALL_PASSCODE,
    port: Number(env.PORT ?? 3000),
  };
}
