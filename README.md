# openclaw-agora-voice-bridge

OpenClaw 에이전트와 Agora로 음성 통화하는 헬퍼 서버. 블로그 시리즈 "내 AI 에이전트에게 전화 걸기"의 코드다.

현재 단계: 1단계(RTC 토큰 발급, 브라우저 채널 입장)

## 준비

- Node.js 22 이상
- App Certificate가 켜진 Agora 프로젝트
- [Agora CLI](https://docs.agora.io/en/introduction/agora-cli)

## 실행

```bash
npm install
agora project use openclaw-voice
agora project env write .env
printf '\nCALL_PASSCODE=%s\n' "$(openssl rand -hex 16)" >> .env
npm start
```

같은 컴퓨터의 브라우저에서 http://127.0.0.1:3000 을 연다. 통화 암호는 `.env`의 `CALL_PASSCODE` 값이다.

다른 컴퓨터에서 열려면 그 컴퓨터에서 `ssh -L 3000:127.0.0.1:3000 <서버 주소>`를 실행하고 같은 주소를 연다. 브라우저는 HTTPS나 localhost에서만 마이크를 열어 주기 때문에 `http://<내부 IP>:3000`으로는 시험할 수 없다.

## 엔드포인트

| 경로 | 역할 | 인증 |
|---|---|---|
| `GET /health` | 서버 생존 확인 | 없음 |
| `GET /token` | 새 채널 이름, uid, RTC 토큰 발급 (1시간 유효) | `x-call-passcode` 헤더 |

## 테스트

```bash
npm test
```
