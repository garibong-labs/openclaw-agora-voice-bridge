# openclaw-agora-voice-bridge

OpenClaw 에이전트와 Agora로 음성 통화하는 브릿지 서버. 블로그 시리즈 "내 AI 에이전트에게 전화 걸기"의 코드다.

현재 단계: 3단계(OpenClaw 어댑터). `.env`에 `PUBLIC_URL`을 넣기 전에는 Agora가 제공하는 모델이 답한다.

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

## OpenClaw 연결

통화 한 번에서 말이 오가는 길은 이렇다.

브라우저 → Agora(음성 인식) → 공개 주소 → 어댑터(이 서버) → OpenClaw 게이트웨이(127.0.0.1)

1. OpenClaw 설정에서 `gateway.http.endpoints.chatCompletions.enabled`를 `true`로 켠다.
2. `.env`에 `OPENCLAW_GATEWAY_TOKEN`과 `OPENCLAW_AGENT`를 넣는다.
3. 이 서버와 같은 컴퓨터에서 Cloudflare Quick Tunnel로 공개 주소를 만든다. 이 창은 계속 켜 둔다.

   ```bash
   cloudflared tunnel --url http://127.0.0.1:3000
   ```

4. 다른 창에서 그 주소를 넘겨 서버를 시작한다. 주소는 터널을 켤 때마다 바뀐다.

   ```bash
   PUBLIC_URL=https://<임의의 주소 값>.trycloudflare.com npm start
   ```

브라우저에서도 이 주소를 연다. HTTPS라서 휴대폰에서도 마이크를 쓸 수 있다.

### 공개 주소가 열리지 않을 때

`Could not resolve host`가 나오면 터널을 껐다 켜지 말고 기다린다. 새 주소가 열리기까지 몇 분에서 20분 넘게 걸렸다는 보고가 있다([cloudflared 이슈 1835](https://github.com/cloudflare/cloudflared/issues/1835)). 아래 명령에 IP 주소가 나오면 열린 것이다.

```bash
dig +short @kevin.ns.cloudflare.com <임의의 주소 값>.trycloudflare.com
```

Cloudflare 문서는 Quick Tunnel이 SSE를 지원하지 않는다고 설명한다. 2026년 12월 23일 시험에서는 어댑터가 쓰는 POST 요청의 응답이 1초 간격으로 실시간 도착했다.

### 보안과 말 끊기

게이트웨이는 공개하지 않는다. Agora가 어댑터를 부를 때는 통화마다 새로 만든 API 키를 쓰고, 통화가 끝나면 그 API 키는 쓸 수 없다. 통화 내용은 Agora에 보관하지 않도록 요청한다(`data_policy.retention: none`).

사용자가 말을 끊으면 Agora가 연결을 닫고, 어댑터가 OpenClaw 요청도 닫아 에이전트 실행을 멈춘다. 답변마다 첫 글자까지 걸린 시간이 터미널에 남는다.

## 엔드포인트

| 경로 | 역할 | 인증 |
|---|---|---|
| `GET /health` | 서버 생존 확인 | 없음 |
| `GET /token` | 새 채널 이름, uid, RTC 토큰 발급 (1시간 유효) | `x-call-passcode` 헤더 |
| `POST /start` | 채널에 ConvoAI 에이전트 투입 | `x-call-passcode` 헤더 |
| `POST /stop` | 에이전트 세션 종료 | `x-call-passcode` 헤더 |
| `GET /history/:sessionId` | 진행 중인 통화의 대화 기록 | `x-call-passcode` 헤더 |
| `POST /llm/chat/completions` | Agora가 부르는 OpenClaw 어댑터 | 통화마다 만드는 API 키 |

통화는 사용자가 나간 뒤 15초 또는 시작 후 10분에 자동으로 끝난다.

## 설정

`.env`에서 음성 인식 엔진(`ASR_VENDOR`)과 보이스(`TTS_VOICE`)를 바꿀 수 있다. `.env.example`에 설명이 있다. 바꾼 뒤에는 서버를 다시 시작한다.

## 테스트

```bash
npm test
```
