// OpenClaw 게이트웨이에 한 번 묻고, 답을 글자 조각이 오는 대로 넘긴다.
// signal이 취소되면 연결을 끊는다. 게이트웨이는 연결이 끊기면 에이전트 실행도 멈춘다.
export async function* askOpenClaw(config, { messages, signal }) {
  const response = await fetch(`${config.gatewayUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.gatewayToken}`,
      'Content-Type': 'application/json',
      ...(config.model && { 'x-openclaw-model': config.model }),
    },
    // user가 같으면 게이트웨이가 같은 세션을 이어 쓴다. 지난 통화의 내용도 여기에 남는다.
    body: JSON.stringify({
      model: `openclaw/${config.agent}`,
      user: config.sessionUser,
      stream: true,
      messages,
    }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`OpenClaw ${response.status} ${(await response.text()).slice(0, 200)}`);
  }

  for await (const data of readEvents(response.body)) {
    if (data === '[DONE]') return;
    const chunk = JSON.parse(data);
    // 실행이 실패해도 HTTP 상태는 200이다. 오류는 스트림 안에 담겨 온다.
    if (chunk.error) throw new Error(`OpenClaw ${chunk.error.message}`);
    const content = chunk.choices?.[0]?.delta?.content;
    if (content) yield content;
  }
  throw new Error('OpenClaw 응답이 끝나기 전에 연결이 끊겼습니다.');
}

// SSE에서 data 줄만 꺼낸다. 한 줄이 여러 조각으로 나뉘어 올 수 있다.
async function* readEvents(body) {
  let buffer = '';
  for await (const text of body.pipeThrough(new TextDecoderStream())) {
    buffer += text;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
}
