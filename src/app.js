import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createCallCredentials } from './token.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const rtcSdkFile = fileURLToPath(import.meta.resolve('agora-rtc-sdk-ng'));

const sha256 = (value) => createHash('sha256').update(value).digest();

// 길이가 다른 값도 같은 시간에 비교하도록 해시끼리 비교한다.
function requirePasscode(passcode) {
  const expected = sha256(passcode);
  return (req, res, next) => {
    const given = sha256(req.get('x-call-passcode') ?? '');
    if (timingSafeEqual(given, expected)) return next();
    res.status(401).json({ error: '통화 암호가 맞지 않습니다.' });
  };
}

export function createApp(config) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (req, res) => res.json({ ok: true }));

  app.get('/token', requirePasscode(config.passcode), (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(createCallCredentials(config));
  });

  // Agora Web SDK는 CDN 대신 설치된 패키지에서 내려준다. 버전이 package.json에 고정된다.
  app.get('/vendor/agora-rtc.js', (req, res) => res.sendFile(rtcSdkFile));
  app.use(express.static(publicDir));

  return app;
}
