const fs = require('fs');

async function createTab(url = 'about:blank') {
  const r = await fetch('http://127.0.0.1:9222/json/new?' + encodeURIComponent(url), { method: 'PUT' });
  return r.json();
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });
  function send(method, params = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  await send('Runtime.enable');
  await send('Page.enable');
  return { ws, send, close: () => ws.close() };
}

async function navigate(sess, url, waitMs = 2500) {
  await sess.send('Page.navigate', { url });
  await new Promise((r) => setTimeout(r, waitMs));
}

async function evaluate(sess, expression, awaitPromise = true) {
  const r = await sess.send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new Error('CDP eval exception: ' + JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function uiSnapshot(sess) {
  return evaluate(sess, `({url:location.href, title:document.title, text:document.body.innerText.slice(0,3000), html:document.body.innerHTML.slice(0,6000)})`);
}

async function waitFor(sess, condition, timeoutMs = 6000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if (await evaluate(sess, condition)) return true; } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('waitFor timeout: ' + condition);
}

async function clickSelector(sess, selector) {
  const rect = await evaluate(sess, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
  if (!rect) throw new Error('element not found: ' + selector);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await sess.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  }
}

async function typeInput(sess, selector, value) {
  await evaluate(sess, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('no input '+${JSON.stringify(selector)}); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); return e.value; })()`);
}

async function selectAntd(sess, selector, optionText) {
  const hasOpen = `document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').length > 0`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!(await evaluate(sess, hasOpen))) {
      await clickSelector(sess, selector);
      await new Promise(r => setTimeout(r, 350));
    }
    const rect = await evaluate(sess, `(() => { const opts = Array.from(document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')); const o = opts.find(x => x.innerText.trim() === ${JSON.stringify(optionText)} || (x.getAttribute('title')||'') === ${JSON.stringify(optionText)}); if (!o) return {found:false, opts:opts.map(x=>x.innerText.trim())}; o.scrollIntoView({block:'center'}); const r = o.getBoundingClientRect(); return {found:true, x:r.left+r.width/2, y:r.top+r.height/2, text:o.innerText.trim()}; })()`);
    if (!rect.found) {
      await clickSelector(sess, selector);
      await new Promise(r => setTimeout(r, 300));
      continue;
    }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await sess.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    }
    await sess.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await sess.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await new Promise(r => setTimeout(r, 250));
    const shown = await evaluate(sess, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e?.closest('.ant-select')?.querySelector('.ant-select-selection-item')?.innerText.trim(); })()`);
    if (shown === optionText) return rect.text;
  }
  throw new Error('selectAntd verification failed: ' + optionText);
}

async function loginUi(sess, username, password = 'Passw0rd!', url = 'http://127.0.0.1:5173') {
  const r = await fetch('http://127.0.0.1:3001/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await r.json();
  if (r.status !== 200) throw new Error('loginUi failed: ' + JSON.stringify(body));
  await navigate(sess, url, 1200);
  await evaluate(sess, `localStorage.setItem('csep-auth', JSON.stringify({state:${JSON.stringify({accessToken: body.accessToken, refreshToken: body.refreshToken, user: body.user})},version:0}))`);
  return body;
}

async function clickText(sess, text) {
  const rect = await evaluate(sess, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => x.innerText.trim() === ${JSON.stringify(text)}); if (!b) return null; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2, disabled:b.disabled}; })()`);
  if (!rect) throw new Error('button not found: ' + text);
  if (rect.disabled) throw new Error('button disabled: ' + text);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await sess.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  }
}

module.exports = { createTab, connect, navigate, evaluate, uiSnapshot, waitFor, clickSelector, clickText, typeInput, selectAntd, loginUi };
