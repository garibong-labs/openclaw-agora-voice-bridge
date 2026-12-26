import { randomBytes, randomUUID } from 'node:crypto';
import { GREETING, MAX_DURATION_MS, VOICE_RULES } from './agent.js';
import { askOpenClaw } from './openclaw.js';
import { createSpeechFilter } from './speech.js';

// 도구를 쓰는 답은 오래 걸린다. 그래도 이 시간을 넘기면 포기한다.
const TURN_TIMEOUT_MS = 120_000;
const KEY_TTL_MS = MAX_DURATION_MS + 60_000;

// ConvoAI의 LLM 자리에 들어가 OpenClaw의 답을 전한다.
// 통화마다 API 키를 새로 만들고, 통화가 끝나면 폐기한다. 게이트웨이 토큰은 밖으로 나가지 않는다.
export function createAdapter(config, { turnTimeoutMs = TURN_TIMEOUT_MS, log = console.log } = {}) {
  const calls = new Map();

  function openCall() {
    const key = randomBytes(32).toString('hex');
    const call = {
      key,
      sessionId: null, // 세션이 만들어진 뒤에 정해진다
      turns: [],
      current: null,
      close() {
        clearTimeout(expiry);
        calls.delete(key);
        call.current?.abort();
      },
      history: () => [
        { role: 'assistant', content: GREETING },
        ...call.turns.flatMap(({ user, assistant }) => [
          { role: 'user', content: user },
          ...(assistant ? [{ role: 'assistant', content: assistant }] : []),
        ]),
      ],
    };
    // 브라우저가 /stop을 부르지 못하고 사라져도 API 키는 만료된다.
    const expiry = setTimeout(call.close, KEY_TTL_MS).unref();
    calls.set(key, call);
    return call;
  }

  // 사용자의 말 한 번에 요청이 한 번 온다. 요청은 다음 중 하나로 끝난다.
  //   완료: 답을 끝까지 보냈다.
  //   취소: Agora가 연결을 끊었거나(말 끊기), 다음 요청이 왔거나, 통화가 끝났다.
  //   실패: OpenClaw 오류 또는 시간 초과. 보낸 말이 없으면 502를 돌려주어 failure_message가 나오게 한다.
  async function handleTurn(req, res) {
    const call = calls.get(req.get('authorization')?.replace(/^Bearer /, ''));
    if (!call) return res.status(401).json({ error: { message: 'API 키가 맞지 않습니다.' } });
    const heard = lastUserText(req.body?.messages);
    if (!heard) return res.status(400).json({ error: { message: '사용자의 말이 없습니다.' } });

    call.current?.abort();
    const cancel = new AbortController();
    call.current = cancel;
    res.on('close', () => cancel.abort());

    const turn = { heard, user: heard, assistant: '', failed: false };
    const previous = call.turns.at(-1);
    if (previous?.assistant === '') {
      const added = withoutRepeat(heard, previous);
      if (previous.failed) {
        // 실패한 말은 다시 묻지 않는다. 도구가 이미 실행됐을 수 있다.
        turn.user = added || heard;
      } else {
        // 답을 듣기 전에 이어서 말하면 두 말을 합쳐 다시 묻는다. Agora가 보낸 말에 앞의 말이 빠져 있을 수 있다.
        call.turns.pop();
        turn.user = [previous.user, added].filter(Boolean).join('\n');
      }
    }
    call.turns.push(turn);

    const send = createSender(res);
    const filter = createSpeechFilter();
    const say = (text) => {
      if (!text.trim() && !turn.assistant) return;
      turn.assistant += text;
      if (text) send({ content: text });
    };
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);
    let firstTextMs = null;
    const report = (result) => log(`OpenClaw 응답 ${result}: 첫 글자 ${firstTextMs ?? '-'}ms, 전체 ${elapsed()}ms`);

    try {
      const answer = askOpenClaw(config, {
        messages: [
          { role: 'system', content: VOICE_RULES },
          { role: 'user', content: turn.user },
        ],
        signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(turnTimeoutMs)]),
      });
      for await (const text of answer) {
        firstTextMs ??= elapsed();
        say(filter.push(text));
      }
      say(filter.flush());
      if (!turn.assistant) throw new Error('읽을 수 있는 답이 없습니다.');
      send({}, 'stop');
      res.end('data: [DONE]\n\n');
      report('완료');
    } catch (error) {
      if (cancel.signal.aborted) {
        res.destroy();
        return report('취소');
      }
      turn.failed = true;
      report(`실패(${error.message})`);
      if (!res.headersSent) return res.status(502).json({ error: { message: 'OpenClaw가 답하지 못했습니다.' } });
      // 이미 말하기 시작했으면 받은 데까지만 들려주고 끝낸다.
      send({}, 'stop');
      res.end('data: [DONE]\n\n');
    } finally {
      if (call.current === cancel) call.current = null;
    }
  }

  const findCall = (sessionId) => [...calls.values()].find((call) => call.sessionId === sessionId);

  return { openCall, findCall, handleTurn };
}

// 지난 대화는 OpenClaw 세션에 남아 있으므로 마지막 답 이후의 말만 보낸다.
function lastUserText(messages) {
  if (!Array.isArray(messages)) return '';
  const lastAnswer = messages.findLastIndex((message) => message?.role === 'assistant');
  return messages
    .slice(lastAnswer + 1)
    .filter((message) => message?.role === 'user')
    .map(({ content }) => (Array.isArray(content) ? content.map((part) => part?.text ?? '').join(' ') : content))
    .filter((text) => typeof text === 'string' && text.trim())
    .map((text) => text.trim())
    .join('\n');
}

// Agora가 앞의 말을 다시 보냈으면 그 부분을 빼고 새로 한 말만 남긴다.
function withoutRepeat(heard, previous) {
  const repeated = [previous.user, previous.heard]
    .find((text) => heard.startsWith(text) && /^(\s|$)/.test(heard.slice(text.length)));
  return repeated ? heard.slice(repeated.length).trim() : heard;
}

// OpenAI 형식의 스트리밍 응답. 첫 조각을 보낼 때 응답을 시작한다.
function createSender(res) {
  const identity = {
    id: `chatcmpl-${randomUUID()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'openclaw',
  };
  return (delta, finishReason = null) => {
    if (!res.headersSent) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    }
    const choices = [{ index: 0, delta, finish_reason: finishReason }];
    res.write(`data: ${JSON.stringify({ ...identity, choices })}\n\n`);
  };
}
