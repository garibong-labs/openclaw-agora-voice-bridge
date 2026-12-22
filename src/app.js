import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { AgoraApiError, createAgoraApi } from './agora-api.js';
import { createCallCredentials, createCallRegistry } from './token.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const rtcSdkFile = fileURLToPath(import.meta.resolve('agora-rtc-sdk-ng'));

const sha256 = (value) => createHash('sha256').update(value).digest();
const isSessionId = (value) => /^[0-9a-z]{32}$/i.test(value);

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
  const agora = createAgoraApi(config);
  const calls = createCallRegistry();
  app.disable('x-powered-by');

  app.get('/health', (req, res) => res.json({ ok: true }));

  // Agora Web SDK는 CDN 대신 설치된 패키지에서 내려준다. 버전이 package-lock.json에 고정된다.
  app.get('/vendor/agora-rtc.js', (req, res) => res.sendFile(rtcSdkFile));
  app.use(express.static(publicDir));

  // 여기부터는 모두 통화 암호가 필요하다.
  app.use(requirePasscode(config.passcode), express.json());
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/token', (req, res) => {
    const credentials = createCallCredentials(config);
    calls.add(credentials);
    res.json(credentials);
  });

  app.post('/start', async (req, res) => {
    if (!calls.take(req.body)) {
      return res.status(400).json({ error: '/token이 발급한 뒤 아직 쓰지 않은 channel과 uid가 필요합니다.' });
    }
    const { channel, uid } = req.body;
    res.status(201).json(await agora.startSession({ channel, uid }));
  });

  app.post('/stop', async (req, res) => {
    if (!isSessionId(req.body?.sessionId)) {
      return res.status(400).json({ error: 'sessionId가 필요합니다.' });
    }
    res.json(await agora.stopSession(req.body.sessionId));
  });

  app.get('/history/:sessionId', async (req, res) => {
    if (!isSessionId(req.params.sessionId)) {
      return res.status(400).json({ error: 'sessionId가 필요합니다.' });
    }
    res.json(await agora.readHistory(req.params.sessionId));
  });

  app.use((error, req, res, next) => {
    if (error instanceof AgoraApiError) {
      console.error(`Agora API ${error.status} ${error.message}`);
      return res.status(502).json({ error: `Agora API ${error.status} ${error.message}` });
    }
    console.error(error);
    res.status(error.status ?? 500).json({ error: '서버 오류입니다. 터미널 로그를 확인하세요.' });
  });

  return app;
}
