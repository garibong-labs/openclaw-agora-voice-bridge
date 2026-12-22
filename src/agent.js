import { AGENT_UID } from './token.js';

const managed = { mode: 'managed' };

const INSTRUCTIONS = [
  '너는 전화로 대화하는 비서다. 한국어로 답한다.',
  '네 답은 음성으로 바뀌어 사용자에게 들린다. 텍스트로만 대화한다고 말하지 않는다.',
  '소리 내어 읽기 좋게 한두 문장으로 짧게 답한다.',
  '마크다운, 목록, 이모지, 코드를 쓰지 않는다.',
].join('\n');

const ASR = {
  ares: { credential: managed, vendor: 'ares', language: 'ko-KR' },
  deepgram: { credential: managed, vendor: 'deepgram', model: 'nova-3', language: 'ko' },
};
export const ASR_VENDORS = Object.keys(ASR);

export const MAX_DURATION_MS = 10 * 60_000;

// 세션 시작 요청의 본문. 에이전트 설정을 Console에 저장하지 않고 통화마다 통째로 넘긴다.
export function buildSessionRequest({ asrVendor, ttsVoice }, { channel, uid, agentToken }) {
  return {
    agent: {
      instructions: INSTRUCTIONS,
      greeting: { mode: 'text', on: 'first_join', text: '안녕하세요. 듣고 있어요.' },
      pipeline: {
        mode: 'cascaded',
        asr: ASR[asrVendor],
        // 2단계에서는 음성 구간만 확인하려고 Agora가 제공하는 모델을 쓴다. 3단계에서 어댑터로 바꾼다.
        llm: { credential: managed, vendor: 'openai', style: 'openai', model: 'gpt-4.1-mini' },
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
  };
}
