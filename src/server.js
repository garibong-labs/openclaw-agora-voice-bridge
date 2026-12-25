import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();

// 127.0.0.1에만 연다. 외부 접속은 터널을 거친다.
createApp(config).listen(config.port, '127.0.0.1', (error) => {
  if (error) throw error;
  console.log(`브릿지 서버: http://127.0.0.1:${config.port}`);
});
