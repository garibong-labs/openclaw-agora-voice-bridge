import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpeechFilter } from '../src/speech.js';

// 글자 하나씩 넣어도 결과가 같아야 한다.
function speak(text) {
  const filter = createSpeechFilter();
  return [...text].map((char) => filter.push(char)).join('') + filter.flush();
}

test('강조, 제목, 목록 표시와 이모지를 뺀다', () => {
  assert.equal(speak('## 결과\n- **빌드**는 `성공`했어요 ✨\n'), '결과\n빌드는 성공했어요 \n');
});

test('링크는 글자만 읽고 주소는 읽지 않는다', () => {
  assert.equal(speak('[문서](https://a.b/c)를 봐요. https://a.b/c 예요.'), '문서를 봐요. 링크 예요.');
});

test('코드 블록은 읽지 않는다', () => {
  assert.equal(speak('이렇게 해요.\n```js\nlet a = 1;\n```\n끝이에요.'), '이렇게 해요.\n끝이에요.');
});

test('소수점과 밑줄이 든 이름은 그대로 둔다', () => {
  assert.equal(speak('버전은 3.5이고 파일은 my_file이에요.'), '버전은 3.5이고 파일은 my_file이에요.');
});

test('숫자 사이의 물결표와 별표는 뜻을 살려 읽는다', () => {
  assert.equal(speak('**3~5분** 걸려요.'), '3에서 5분 걸려요.');
  assert.equal(speak('9시 ~ 오후 6시, ~~취소~~ 2*3이에요.'), '9시에서 오후 6시, 취소 2 곱하기 3이에요.');
});

test('문장이 끝나면 다음 문장을 기다리지 않고 내보낸다', () => {
  const filter = createSpeechFilter();
  assert.equal(filter.push('네, 됐어요. 그리'), '네, 됐어요. ');
  assert.equal(filter.flush(), '그리');
  assert.equal(filter.push('찾아볼게요. '), '찾아볼게요. ');
  assert.equal(filter.flush(), '');
});
