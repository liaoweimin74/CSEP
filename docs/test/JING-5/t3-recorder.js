const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 't3-results.json');
let results = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};

function set(caseId, status, evidence, note = '') {
  results[caseId] = {
    status,
    evidence: String(evidence || '').slice(0, 1200),
    note,
    at: new Date().toISOString(),
  };
  fs.writeFileSync(FILE, JSON.stringify(results, null, 2), 'utf8');
  console.log(`${status.padEnd(8)} ${caseId} ${note}`);
}

function get(caseId) { return results[caseId]; }
function all() { return results; }
function count() {
  const c = { PASS: 0, FAIL: 0, BLOCKED: 0, TOTAL: Object.keys(results).length };
  for (const v of Object.values(results)) c[v.status] = (c[v.status] || 0) + 1;
  return c;
}
module.exports = { set, get, all, count };
