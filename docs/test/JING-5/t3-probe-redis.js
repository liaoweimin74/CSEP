const Redis = require('D:/workspace/CSEP/backend/node_modules/ioredis');
(async () => {
  const r = new Redis('redis://127.0.0.1:6379');
  console.log('PING:', await r.ping());
  const keys = await r.keys('bull:csep.student-match*');
  console.log('keys:', keys);
  for (const k of keys) {
    const t = await r.type(k);
    if (t === 'hash') console.log(' HASH', k, JSON.stringify(await r.hgetall(k)).slice(0, 500));
    else if (t === 'zset') console.log(' ZSET', k, JSON.stringify(await r.zrange(k, 0, -1, 'WITHSCORES')).slice(0, 500));
    else if (t === 'list') console.log(' LIST', k, JSON.stringify(await r.lrange(k, 0, -1)).slice(0, 500));
    else console.log(' ', t, k, JSON.stringify(await r.get(k)).slice(0, 300));
  }
  await r.quit();
})();
