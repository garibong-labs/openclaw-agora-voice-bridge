// 화면용 글을 소리 내어 읽을 글로 바꾼다. 지시문으로도 막지만 모델이 늘 지키지는 않는다.
function toSpeech(text) {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 링크는 글자만 남긴다
    .replace(/https?:\/\/\S+/g, '링크')
    .replace(/^\s*(?:#{1,6}|[-*+>])\s+/gm, '') // 제목, 목록, 인용 표시
    .replace(/[*`~|]|__/g, '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/[ \t]+/g, ' ');
}

// 링크나 강조 표시가 조각 사이에서 잘리지 않게 문장이나 줄이 끝날 때까지 모았다가 바꾼다.
export function createSpeechFilter() {
  let buffer = '';
  let inCode = false;

  function convert(segment) {
    // 코드 블록은 읽지 않는다.
    if (segment.trimStart().startsWith('```')) {
      inCode = !inCode;
      return '';
    }
    return inCode ? '' : toSpeech(segment);
  }

  return {
    push(text) {
      buffer += text;
      const segments = buffer.split(/(?<=\n|[.!?。…]\s)/);
      buffer = segments.pop();
      return segments.map(convert).join('');
    },
    flush() {
      const rest = convert(buffer);
      buffer = '';
      return rest;
    },
  };
}
