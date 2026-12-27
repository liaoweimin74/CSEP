const C = require('./t3-cdp.js');
(async () => {
  const tab = await C.createTab('http://127.0.0.1:5173/register/student');
  console.log('tab', tab.id, tab.url);
  const s = await C.connect(tab.webSocketDebuggerUrl);
  await C.navigate(s, 'http://127.0.0.1:5173/register/student', 3000);
  const snap = await C.uiSnapshot(s);
  console.log('URL=', snap.url, 'TITLE=', snap.title);
  console.log('TEXT=', snap.text.slice(0, 1500));
  console.log('SELECTS=', await C.evaluate(s, `Array.from(document.querySelectorAll('select')).map(x=>({name:x.name,opts:Array.from(x.options).map(o=>o.value+'|'+o.text)}))`));
  console.log('INPUTS=', await C.evaluate(s, `Array.from(document.querySelectorAll('input')).map(x=>({type:x.type,name:x.name,id:x.id,placeholder:x.placeholder}))`));
  s.close();
})().catch((e) => { console.error('ERR', e); process.exit(1); });
