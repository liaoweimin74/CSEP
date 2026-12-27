const C = require('./t3-cdp.js');
const L = require('./t3-lib.js');
(async () => {
  const p = L.db();
  const s = await C.connect((await C.createTab('http://127.0.0.1:5173/student/privacy')).webSocketDebuggerUrl);
  await C.loginUi(s, '2023123456');
  await C.navigate(s, 'http://127.0.0.1:5173/student/privacy', 2000);
  await C.clickSelector(s, '.ant-switch');
  await new Promise(r => setTimeout(r, 400));
  console.log('POP', await C.evaluate(s, `Array.from(document.querySelectorAll('.ant-popover,.ant-popconfirm')).map(x=>({cls:x.className,text:x.innerText.trim(),btns:Array.from(x.querySelectorAll('button')).map(b=>b.innerText.trim())}))`));
  console.log('RADIOS', await C.evaluate(s, `Array.from(document.querySelectorAll('[role=radio]')).map(x=>x.innerText.trim().slice(0,40))`));
  await p.$disconnect();
  s.close();
})();
