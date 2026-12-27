const { PrismaClient } = require('D:/workspace/CSEP/backend/node_modules/@prisma/client');
const DB = 'postgresql://csep:csep_t3_verify@127.0.0.1:5433/csep?schema=public';
const BASE = process.env.T3_BASE || 'http://127.0.0.1:3001';
const fs = require('fs');
const path = require('path');
const LOG_FILE = path.join(__dirname, 't3-execution-trace.log');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  console.log(line);
}

function db() {
  return new PrismaClient({ datasources: { db: { url: DB } } });
}

let seq = 0;
async function req(method, urlPath, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + urlPath, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  log(`HTTP ${method} ${urlPath} -> ${res.status} ${JSON.stringify(json).slice(0, 400)}`);
  return { status: res.status, body: json, text };
}

async function login(username, password = 'Passw0rd!') {
  const r = await req('POST', '/api/auth/login', { body: { username, password } });
  return r.status === 200 ? r.body.accessToken || r.body.token : null;
}

function readLog() {
  return fs.existsSync(path.join(__dirname, 't3-evidence-server.log'))
    ? fs.readFileSync(path.join(__dirname, 't3-evidence-server.log'), 'utf8') : '';
}

async function registerStudent(prisma, idx, overrides = {}) {
  const suffix = `${Date.now().toString(36)}${idx}${Math.floor(Math.random() * 1000)}`;
  const studentNo = `T3${suffix}`.slice(0, 32);
  const email = `${studentNo.toLowerCase()}@university.edu.cn`;
  const data = {
    studentNo,
    name: `T3学生${idx}`,
    email,
    code: '000000',
    major: '计算机科学与技术',
    degree: 'BACHELOR',
    gradeStage: 'BACHELOR_1',
    enrollmentYear: 2023,
    graduationYear: 2027,
    password: 'Passw0rd16',
    ...overrides,
  };
  const before = readLog().length;
  const c = await req('POST', '/api/students/register/code', { body: { studentNo, email } });
  if (c.status !== 200) throw new Error('sendRegisterCode failed: ' + JSON.stringify(c.body));
  let code = null;
  for (let i = 0; i < 30; i++) {
    const tail = readLog().slice(before);
    const m = tail.match(/验证码=(\d{6})/);
    if (m) { code = m[1]; break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!code) throw new Error('verification code not found in server log');
  data.code = code;
  const r = await req('POST', '/api/students/register', { body: data });
  if (r.status !== 201) throw new Error('register failed: ' + JSON.stringify(r.body));
  const row = await prisma.user.findUnique({ where: { username: studentNo }, include: { student: true } });
  return { r, data, userId: row.id, studentId: row.student.id, studentNo, email, code };
}

async function approveStudent(userId, adminToken) {
  const r = await req('POST', `/api/students/review/${userId}/approve`, { token: adminToken });
  return r;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${msg || 'not equal'}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  }
}

async function upsertMR(prisma, studentId, jobId, matchScore = 90) {
  const data = {
    matchScore,
    skillScore: matchScore,
    educationMajorScore: matchScore,
    locationScore: matchScore,
    salaryScore: matchScore,
    directionSemanticScore: matchScore,
    experienceSemanticScore: matchScore,
    reason: 'T3 执行集构造夹具',
    computedAt: new Date(),
  };
  return prisma.matchResult.upsert({
    where: { studentId_jobId: { studentId, jobId } },
    create: { studentId, jobId, ...data },
    update: data,
  });
}

module.exports = { DB, BASE, log, db, req, login, registerStudent, approveStudent, assert, eq, readLog, upsertMR };
