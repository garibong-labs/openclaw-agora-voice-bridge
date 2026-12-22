import { AGENT_UID } from './token.js';

const managed = { mode: 'managed' };

export const GREETING = '안녕하세요. 듣고 있어요.';

export const VOICE_RULES = [
  '지금은 전화 통화 중이다. 네 답은 음성으로 바뀌어 사용자에게 들린다. 한국어로 답한다.',
  '소리 내어 읽기 좋게 한두 문장으로 짧게 답한다.',
  '마크다운, 목록, 이모지, 코드, 주소를 쓰지 않는다.',
  '사용자의 말은 음성 인식을 거쳐 틀릴 수 있다. 되돌리기 어려운 일은 실행하기 전에 다시 확인한다.',
].join('\n');

const ASR = {
  ares: { credential: managed, vendor: 'ares', language: 'ko-KR' },
  deepgram: { credential: managed, vendor: 'deepgram', model: 'nova-3', language: 'ko' },
};
export const ASR_VENDORS = Object.keys(ASR);

export const MAX_DURATION_MS = 10 * 60_000;

// 2단계에서 음성 구간만 확인할 때 쓰는 모델. PUBLIC_URL이 없으면 지금도 이것을 쓴다.
const MANAGED_LLM = { credential: managed, vendor: 'openai', style: 'openai', model: 'gpt-4.1-mini' };

const adapterLlm = ({ url, key }) => ({
  credential: { mode: 'byok', fields: { api_key: key } },
  vendor: 'openai',
  style: 'openai',
  model: 'openclaw', // 필수 값이라 채운다. 실제 에이전트와 모델은 어댑터가 정한다.
  url,
  failure_message: '답을 가져오지 못했어요. 다시 말씀해 주세요.',
});

// OpenClaw는 첫 글자까지 몇 초가 걸린다. 그 사이의 침묵을 한 번 메운다.
const FILLER_WORDS = {
  enabled: true,
  trigger: { mode: 'fixed_time', response_wait_ms: 1_500 },
  content: {
    mode: 'static',
    phrases: ['잠시만요.', '확인해 볼게요.', '네, 잠깐만요.', '음, 찾아볼게요.'],
    selection_rule: 'shuffle',
  },
};

// 세션 시작 요청의 본문. 에이전트 설정을 Console에 저장하지 않고 통화마다 통째로 넘긴다.
// adapter({ url, key })가 있으면 OpenClaw가 답하고, 없으면 Agora가 제공하는 모델이 답한다.
export function buildSessionRequest({ asrVendor, ttsVoice }, { channel, uid, agentToken, adapter }) {
  return {
    agent: {
      instructions: VOICE_RULES,
      greeting: { mode: 'text', on: 'first_join', text: GREETING },
      ...(adapter && { filler_words: FILLER_WORDS }),
      pipeline: {
        mode: 'cascaded',
        asr: ASR[asrVendor],
        llm: adapter ? adapterLlm(adapter) : MANAGED_LLM,
        tts: {
          credential: managed,
          vendor: 'minimax',
          params: {
            model: 'speech-2.8-turbo',
            voice_setting: { voice_id: ttsVoice, speed: 1 },
            language_boost: 'Korean',
          },
        },
        turn_detection: {
          // 문장이 끝났는지 뜻으로 판단하는 semantic 방식은 한국어를 지원하지 않는다.
          end_of_speech: { type: 'vad', silence_duration_ms: 640 },
          interruption: { mode: 'start_of_speech' },
        },
      },
    },
    transport: {
      type: 'rtc',
      channel,
      token: agentToken,
      uid: String(AGENT_UID),
      subscribe_uids: [String(uid)],
    },
    lifecycle: {
      idle_timeout_ms: 15_000, // 사용자가 채널을 나가면 15초 뒤 종료
      max_duration_ms: MAX_DURATION_MS, // 끊는 것을 잊어도 10분이면 종료
    },
    // 개인 비서와 나눈 대화를 Agora에 30일간 남기지 않는다. 대신 Agora의 기록 조회를 쓸 수 없다.
    ...(adapter && { data_policy: { retention: 'none' } }),
  };
}
