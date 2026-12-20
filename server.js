'use strict';

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const BASE_DIR = __dirname;
const DATA_DIR = path.join(BASE_DIR, 'data');
const PUBLIC_DIR = path.join(BASE_DIR, 'public');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PRINT_DIR = path.join(DATA_DIR, 'print-jobs');
const PRINT_SCRIPT = path.join(BASE_DIR, 'print-job.ps1');
const DB_FILE = path.join(DATA_DIR, 'database.json');
const SESSION_TTL = 12 * 60 * 60 * 1000;
const DEFAULT_PASSWORD = '123456';
const VALID_ROLES = ['admin', 'waiter', 'kitchen', 'cashier', 'customer'];

const sessions = new Map();
const printState = { pending: 0, lastResult: null, history: [] };
let printChain = Promise.resolve();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function now() {
  return new Date().toISOString();
}

function log(message) {
  console.log(`[${new Date().toLocaleString('zh-CN')}] ${message}`);
}

function randomId(prefix = '') {
  return prefix + crypto.randomBytes(8).toString('hex');
}

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  try {
    const actual = crypto.scryptSync(String(password), salt, 64);
    const expectedBuffer = Buffer.from(expected, 'hex');
    return actual.length === expectedBuffer.length && crypto.timingSafeEqual(actual, expectedBuffer);
  } catch {
    return false;
  }
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    active: user.active !== false,
    mustChangePassword: !!user.mustChangePassword,
    createdAt: user.createdAt,
  };
}

function printDefaults() {
  return {
    enabled: true,
    mode: 'windows',
    printerName: '',
    host: '',
    port: 9100,
    paperWidth: 80,
    copies: 1,
    autoOnOrder: true,
    autoOnAddItems: false,
    autoOnCheckout: true,
  };
}

function createInitialDatabase() {
  const ts = now();
  const categories = ['热菜', '凉菜', '主食', '汤品', '酒水'].map((name, index) => ({
    id: randomId('cat_'),
    name,
    sort: index + 1,
    active: true,
  }));

  const dishes = [
    ['宫保鸡丁', '热菜', 38, '鸡肉、花生、干辣椒', '微辣'],
    ['红烧肉', '热菜', 48, '五花肉慢炖', ''],
    ['麻婆豆腐', '热菜', 28, '豆腐、肉末、花椒', '中辣'],
    ['番茄炒蛋', '热菜', 22, '家常口味', ''],
    ['凉拌黄瓜', '凉菜', 16, '清爽开胃', ''],
    ['米饭', '主食', 3, '东北大米', ''],
    ['紫菜蛋花汤', '汤品', 12, '清淡', ''],
    ['可乐', '酒水', 6, '330ml', ''],
  ].map(([name, categoryName, price, description, spicy], index) => ({
    id: randomId('dish_'),
    name,
    categoryId: categories.find((category) => category.name === categoryName).id,
    price,
    description,
    spicy,
    image: '',
    active: true,
    sort: index + 1,
    createdAt: ts,
    updatedAt: ts,
  }));

  const tables = Array.from({ length: 10 }, (_, index) => ({
    id: randomId('table_'),
    name: `A${String(index + 1).padStart(2, '0')}`,
    seats: 4,
    active: true,
  }));

  const users = [
    ['admin', '系统管理员', 'admin'],
    ['waiter', '服务员', 'waiter'],
    ['kitchen', '厨房', 'kitchen'],
    ['cashier', '收银员', 'cashier'],
    ['customer', '顾客', 'customer'],
  ].map(([username, name, role]) => ({
    id: randomId('user_'),
    username,
    name,
    role,
    passwordHash: hashPassword(DEFAULT_PASSWORD),
    mustChangePassword: true,
    active: true,
    createdAt: ts,
  }));

  return {
    version: 1,
    createdAt: ts,
    updatedAt: ts,
    settings: {
      restaurantName: '好味道餐馆',
      serviceRate: 0,
      taxRate: 0,
      receiptFooter: '谢谢惠顾，欢迎下次光临',
      currency: '¥',
      print: printDefaults(),
    },
    users,
    categories,
    dishes,
    tables,
    orders: [],
    counters: { orderSeq: 0 },
  };
}

let db;

async function ensureDataDir() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(path.join(DATA_DIR, 'backups'), { recursive: true });
}

async function loadDatabase() {
  await ensureDataDir();
  try {
    const raw = await fsp.readFile(DB_FILE, 'utf8');
    db = JSON.parse(raw);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      log(`读取数据库失败，将使用新数据库：${error.message}`);
    }
    db = createInitialDatabase();
    await saveDatabase();
  }
}

async function saveDatabase() {
  db.updatedAt = now();
  const tempFile = path.join(DATA_DIR, `.database-${process.pid}-${Date.now()}.tmp`);
  await fsp.writeFile(tempFile, JSON.stringify(db, null, 2), 'utf8');
  await fsp.rename(tempFile, DB_FILE);
}

async function migrateDatabase() {
  let changed = false;
  db.users = db.users || [];
  db.orders = db.orders || [];
  db.dishes = db.dishes || [];

  if (!db.users.some((user) => user.username === 'customer')) {
    const admin = db.users.find((user) => user.role === 'admin');
    db.users.push({
      id: randomId('user_'),
      username: 'customer',
      name: '顾客',
      role: 'customer',
      passwordHash: hashPassword(DEFAULT_PASSWORD),
      mustChangePassword: true,
      active: true,
      createdAt: now(),
    });
    changed = true;
    log('已自动添加顾客账号 customer');
  }

  const admin = db.users.find((user) => user.role === 'admin') || db.users[0];
  for (const order of db.orders) {
    if (!order.createdBy) {
      order.createdBy = admin ? admin.id : '';
      order.createdByName = admin ? admin.name : '';
      changed = true;
    }
  }
  for (const dish of db.dishes) {
    if (dish.image === undefined) {
      dish.image = '';
      changed = true;
    }
  }

  if (!db.settings || typeof db.settings !== 'object') {
    db.settings = {};
    changed = true;
  }
  const defaults = printDefaults();
  if (!db.settings.print || typeof db.settings.print !== 'object') {
    db.settings.print = { ...defaults };
    changed = true;
  } else {
    for (const [key, value] of Object.entries(defaults)) {
      if (db.settings.print[key] === undefined) {
        db.settings.print[key] = value;
        changed = true;
      }
    }
  }

  if (changed) await saveDatabase();
}

async function backupDatabase(label = 'auto') {
  try {
    await fsp.access(DB_FILE);
  } catch {
    return null;
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const filename = `database-${stamp}-${label}.json`;
  const target = path.join(DATA_DIR, 'backups', filename);
  await fsp.copyFile(DB_FILE, target);

  const backupDir = path.join(DATA_DIR, 'backups');
  const files = (await fsp.readdir(backupDir))
    .filter((name) => name.startsWith('database-') && name.endsWith('.json'))
    .sort()
    .reverse();
  for (const stale of files.slice(10)) {
    await fsp.unlink(path.join(backupDir, stale)).catch(() => {});
  }
  return filename;
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function sendError(res, status, message, extra = {}) {
  sendJson(res, status, { error: message, ...extra });
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('请求内容过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('请求格式不正确');
  }
}

function parseCookies(req) {
  const result = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

function getSessionUser(req) {
  const token = parseCookies(req).session;
  if (!token) return null;
  const session = sessions.get(token);
  if (!session || session.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  const user = db.users.find((item) => item.id === session.userId && item.active !== false);
  return user || null;
}

function requireUser(req, res, roles) {
  const user = getSessionUser(req);
  if (!user) {
    sendError(res, 401, '请先登录');
    return null;
  }
  if (roles && roles.length && !roles.includes(user.role)) {
    sendError(res, 403, '当前账号没有该操作权限');
    return null;
  }
  return user;
}

function calcTotals(order) {
  const settings = db.settings || {};
  const subtotal = round2(
    (order.items || [])
      .filter((item) => item.status !== 'cancelled')
      .reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0)
  );
  const discount = round2(Math.min(Number(order.discount) || 0, subtotal));
  const serviceFee = round2(((subtotal - discount) * Number(settings.serviceRate || 0)) / 100);
  const tax = round2(((subtotal - discount) * Number(settings.taxRate || 0)) / 100);
  const total = round2(Math.max(0, subtotal - discount + serviceFee + tax));
  return { subtotal, discount, serviceFee, tax, total };
}

function enrichOrder(order) {
  const totals = calcTotals(order);
  const table = db.tables.find((item) => item.id === order.tableId);
  return {
    ...order,
    tableName: table ? table.name : order.tableName || '',
    totals,
    itemCount: (order.items || [])
      .filter((item) => item.status !== 'cancelled')
      .reduce((sum, item) => sum + Number(item.quantity), 0),
  };
}

const SERVER_PAYMENT_LABELS = {
  cash: '现金',
  wechat: '微信',
  alipay: '支付宝',
  card: '银行卡',
  other: '其他',
};

function displayWidth(text) {
  const str = String(text || '');
  let width = 0;
  for (const char of str) {
    const cp = char.codePointAt(0);
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff);
    width += wide ? 2 : 1;
  }
  return width;
}

function padRight(text, width) {
  const str = String(text || '');
  return str + ' '.repeat(Math.max(0, width - displayWidth(str)));
}

function centerText(text, width) {
  const str = String(text || '');
  const padding = Math.max(0, width - displayWidth(str));
  const left = Math.floor(padding / 2);
  return ' '.repeat(left) + str + ' '.repeat(padding - left);
}

function receiptColumns(left, right, width) {
  const leftText = String(left || '');
  const rightText = String(right || '');
  return padRight(leftText, Math.max(4, width - displayWidth(rightText))) + rightText;
}

function localTimeText(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const pad = (num) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function printSettings() {
  const settings = (db.settings && db.settings.print) || {};
  return {
    enabled: settings.enabled !== false,
    mode: ['windows', 'network'].includes(settings.mode) ? settings.mode : 'windows',
    printerName: String(settings.printerName || ''),
    host: String(settings.host || '').trim(),
    port: Number(settings.port) || 9100,
    paperWidth: Number(settings.paperWidth) === 58 ? 58 : 80,
    copies: Math.min(5, Math.max(1, Number(settings.copies) || 1)),
    autoOnOrder: settings.autoOnOrder !== false,
    autoOnAddItems: !!settings.autoOnAddItems,
    autoOnCheckout: settings.autoOnCheckout !== false,
  };
}

function buildKitchenLines(order, settings) {
  const width = settings.paperWidth === 58 ? 32 : 48;
  const shopName = String((db.settings && db.settings.restaurantName) || '点菜系统');
  const lines = [
    centerText(shopName, width),
    centerText('后厨出品单', width),
    '-'.repeat(width),
    '单号：' + (order.code || ''),
    '类型：' + (order.type === 'takeout' ? '外卖' : '堂食'),
    '桌台：' + (order.tableName || '-') + '  人数：' + (order.customerCount || 1),
    '时间：' + localTimeText(order.createdAt),
  ];
  if (order.waiter) lines.push('点菜：' + order.waiter);
  lines.push('-'.repeat(width));
  for (const item of order.items || []) {
    if (item.status === 'cancelled') continue;
    lines.push(padRight(`${item.name}  x${item.quantity}`, width));
    if (item.note) lines.push('  备注：' + item.note);
  }
  lines.push('-'.repeat(width));
  lines.push(centerText('请勿遗漏，谢谢', width));
  return lines;
}

function buildReceiptLines(order, settings) {
  const width = settings.paperWidth === 58 ? 32 : 48;
  const totals = calcTotals(order);
  const shopName = String((db.settings && db.settings.restaurantName) || '点菜系统');
  const lines = [
    centerText(shopName, width),
    centerText('收银小票', width),
    '-'.repeat(width),
    '单号：' + (order.code || ''),
    '桌台：' + (order.tableName || '-') + '  人数：' + (order.customerCount || 1),
    '时间：' + localTimeText(order.paidAt || order.createdAt),
  ];
  if (order.cashierName) lines.push('收银：' + order.cashierName);
  lines.push('-'.repeat(width));
  lines.push(receiptColumns('菜品', '数量  金额', width));
  for (const item of order.items || []) {
    if (item.status === 'cancelled') continue;
    const amount = (Number(item.price) || 0) * (Number(item.quantity) || 0);
    lines.push(receiptColumns(item.name, `x${item.quantity} ${amount.toFixed(2)}`, width));
  }
  lines.push('-'.repeat(width));
  lines.push(receiptColumns('合计', totals.subtotal.toFixed(2), width));
  if (totals.discount) lines.push(receiptColumns('优惠', '-' + totals.discount.toFixed(2), width));
  if (totals.serviceFee) lines.push(receiptColumns('服务费', totals.serviceFee.toFixed(2), width));
  if (totals.tax) lines.push(receiptColumns('税费', totals.tax.toFixed(2), width));
  lines.push(receiptColumns('实收', totals.total.toFixed(2), width));
  lines.push('方式：' + (SERVER_PAYMENT_LABELS[order.paymentMethod] || order.paymentMethod || '-'));
  if (order.paymentMethod === 'cash') {
    lines.push('收现：' + (Number(order.paidAmount) || 0).toFixed(2) + '  找零：' + (Number(order.change) || 0).toFixed(2));
  }
  lines.push('-'.repeat(width));
  lines.push(centerText(String((db.settings && db.settings.receiptFooter) || '谢谢惠顾'), width));
  return lines;
}

function buildPrintJob(order, kind) {
  const settings = printSettings();
  const isKitchen = kind === 'kitchen';
  return {
    id: randomId('print_'),
    kind,
    title: isKitchen ? `后厨单 ${order.code || ''}` : `收银小票 ${order.code || ''}`,
    mode: settings.mode,
    printerName: settings.printerName,
    host: settings.host,
    port: settings.port,
    copies: settings.copies,
    lines: isKitchen ? buildKitchenLines(order, settings) : buildReceiptLines(order, settings),
  };
}

function recordPrintResult(job, ok, detail) {
  const entry = {
    id: job.id,
    title: job.title,
    kind: job.kind,
    ok,
    detail: String(detail || '').slice(0, 300),
    at: now(),
  };
  printState.lastResult = entry;
  printState.history.unshift(entry);
  printState.history = printState.history.slice(0, 20);
  log(`打印${ok ? '成功' : '失败'}：${job.title}${ok ? '' : ` - ${entry.detail}`}`);
}

function runPrintScript(jobFile, mode) {
  return new Promise((resolve, reject) => {
    const executable = process.platform === 'win32' ? 'powershell.exe' : 'powershell';
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      PRINT_SCRIPT,
      '-JobFile',
      jobFile,
      '-Mode',
      mode,
    ];
    const child = spawn(executable, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const timer = setTimeout(() => child.kill(), 30000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`无法启动打印程序：${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ ok: true, output: stdout.trim() });
      const message = stderr.trim() || stdout.trim() || `打印进程退出码 ${code}`;
      reject(new Error(message.slice(0, 500)));
    });
  });
}

async function executePrint(job) {
  if (!['windows', 'network'].includes(job.mode)) throw new Error('打印方式无效');
  await fsp.mkdir(PRINT_DIR, { recursive: true });
  const jobFile = path.join(PRINT_DIR, `${job.id}.json`);
  await fsp.writeFile(jobFile, JSON.stringify(job), 'utf8');
  try {
    return await runPrintScript(jobFile, job.mode);
  } finally {
    await fsp.unlink(jobFile).catch(() => {});
  }
}

function enqueuePrint(job) {
  printState.pending += 1;
  const task = printChain.then(() => executePrint(job));
  printChain = task.catch(() => {});
  task.then(
    (result) => recordPrintResult(job, true, result.output || ''),
    (error) => recordPrintResult(job, false, error.message || '打印失败')
  ).finally(() => { printState.pending -= 1; });
  return task;
}

function triggerAutoPrint(order, kind, allowed) {
  const settings = printSettings();
  if (!settings.enabled || !allowed) return;
  const job = buildPrintJob(order, kind);
  enqueuePrint(job).catch(() => {});
}

function nextOrderCode() {
  const date = new Date();
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('');
  db.counters.orderSeq = Number(db.counters.orderSeq || 0) + 1;
  return `${day}-${String(db.counters.orderSeq).padStart(4, '0')}`;
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('请至少选择一道菜品');
  return items.map((raw) => {
    const dish = db.dishes.find((item) => item.id === raw.dishId && item.active !== false);
    if (!dish) throw new Error('菜品不存在或已下架');
    const quantity = Number(raw.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 999) throw new Error('菜品数量无效');
    return {
      id: randomId('item_'),
      dishId: dish.id,
      name: dish.name,
      price: Number(dish.price),
      quantity,
      note: String(raw.note || '').slice(0, 100),
      status: 'new',
      createdAt: now(),
    };
  });
}

function sortedDishes(includeInactive = false) {
  return [...db.dishes]
    .filter((dish) => includeInactive || dish.active !== false)
    .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0) || a.name.localeCompare(b.name, 'zh-CN'));
}

function sortedCategories() {
  return [...db.categories]
    .filter((category) => category.active !== false)
    .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));
}

function activeTables() {
  return [...db.tables]
    .filter((table) => table.active !== false)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal && !addresses.includes(info.address)) {
        addresses.push(info.address);
      }
    }
  }
  return addresses;
}

function assertName(value, label) {
  const name = String(value || '').trim();
  if (!name) throw new Error(`请填写${label}`);
  return name;
}

function assertPrice(value) {
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) throw new Error('价格无效');
  return round2(price);
}

async function handleApi(req, res, pathname, query) {
  const method = req.method;
  const parts = pathname.split('/').filter(Boolean);

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, { ok: true, time: now() });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readBody(req);
    const username = String(body.username || '').trim().toLowerCase();
    const user = db.users.find(
      (item) => item.active !== false && item.username.toLowerCase() === username
    );
    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      return sendError(res, 401, '账号或密码错误');
    }
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: user.id, expires: Date.now() + SESSION_TTL });
    res.setHeader(
      'Set-Cookie',
      `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL / 1000)}`
    );
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const token = parseCookies(req).session;
    if (token) sessions.delete(token);
    res.setHeader('Set-Cookie', 'session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = requireUser(req, res);
    if (!user) return;
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (pathname === '/api/auth/change-password' && method === 'POST') {
    const user = requireUser(req, res);
    if (!user) return;
    const body = await readBody(req);
    const newPassword = String(body.newPassword || '');
    if (!verifyPassword(body.oldPassword, user.passwordHash)) {
      return sendError(res, 400, '原密码不正确');
    }
    if (newPassword.length < 6) return sendError(res, 400, '新密码至少 6 位');
    if (newPassword === String(body.oldPassword)) return sendError(res, 400, '新密码不能与原密码相同');
    user.passwordHash = hashPassword(newPassword);
    user.mustChangePassword = false;
    await saveDatabase();
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (pathname === '/api/bootstrap' && method === 'GET') {
    const user = requireUser(req, res);
    if (!user) return;
    const isAdmin = user.role === 'admin';
    return sendJson(res, 200, {
      user: publicUser(user),
      settings: db.settings,
      categories: sortedCategories(),
      dishes: sortedDishes(),
      tables: activeTables(),
      users: isAdmin ? db.users.map(publicUser) : undefined,
      can: {
        order: isAdmin || user.role === 'waiter' || user.role === 'customer',
        kitchen: isAdmin || user.role === 'kitchen' || user.role === 'waiter',
        cashier: isAdmin || user.role === 'cashier',
        manage: isAdmin,
        reports: isAdmin || user.role === 'cashier',
        customer: user.role === 'customer',
        viewAllOrders: user.role !== 'customer',
      },
    });
  }

  if (parts[1] === 'dishes') {
    const user = requireUser(req, res);
    if (!user) return;
    const id = parts[2];

    if (pathname === '/api/dishes' && method === 'GET') {
      return sendJson(res, 200, { dishes: sortedDishes(query.get('all') === '1') });
    }
    if (pathname === '/api/dishes' && method === 'POST') {
      if (user.role !== 'admin') return sendError(res, 403, '只有管理员可以管理菜品');
      const body = await readBody(req);
      const category = db.categories.find((item) => item.id === body.categoryId && item.active !== false);
      if (!category) return sendError(res, 400, '请选择有效分类');
      const dish = {
        id: randomId('dish_'),
        name: assertName(body.name, '菜品名称'),
        categoryId: category.id,
        price: assertPrice(body.price),
        description: String(body.description || '').slice(0, 200),
        spicy: String(body.spicy || '').slice(0, 20),
        image: String(body.image || '').slice(0, 500),
        sort: Number(body.sort) || 999,
        active: true,
        createdAt: now(),
        updatedAt: now(),
      };
      db.dishes.push(dish);
      await saveDatabase();
      return sendJson(res, 201, { dish });
    }
    if (id && method === 'PUT') {
      if (user.role !== 'admin') return sendError(res, 403, '只有管理员可以管理菜品');
      const dish = db.dishes.find((item) => item.id === id);
      if (!dish) return sendError(res, 404, '菜品不存在');
      const body = await readBody(req);
      if (body.name !== undefined) dish.name = assertName(body.name, '菜品名称');
      if (body.categoryId !== undefined) {
        const category = db.categories.find((item) => item.id === body.categoryId && item.active !== false);
        if (!category) return sendError(res, 400, '请选择有效分类');
        dish.categoryId = category.id;
      }
      if (body.price !== undefined) dish.price = assertPrice(body.price);
      if (body.description !== undefined) dish.description = String(body.description || '').slice(0, 200);
      if (body.spicy !== undefined) dish.spicy = String(body.spicy || '').slice(0, 20);
      if (body.image !== undefined) dish.image = String(body.image || '').slice(0, 500);
      if (body.sort !== undefined) dish.sort = Number(body.sort) || 999;
      if (body.active !== undefined) dish.active = !!body.active;
      dish.updatedAt = now();
      await saveDatabase();
      return sendJson(res, 200, { dish });
    }
    if (id && method === 'DELETE') {
      if (user.role !== 'admin') return sendError(res, 403, '只有管理员可以管理菜品');
      const dish = db.dishes.find((item) => item.id === id);
      if (!dish) return sendError(res, 404, '菜品不存在');
      dish.active = false;
      dish.updatedAt = now();
      await saveDatabase();
      return sendJson(res, 200, { ok: true });
    }
  }

  if (parts[1] === 'categories') {
    const user = requireUser(req, res);
    if (!user) return;
    if (pathname === '/api/categories' && method === 'GET') {
      return sendJson(res, 200, { categories: sortedCategories() });
    }
    if (user.role !== 'admin') return sendError(res, 403, '只有管理员可以管理分类');
    const body = await readBody(req);
    if (pathname === '/api/categories' && method === 'POST') {
      const category = {
        id: randomId('cat_'),
        name: assertName(body.name, '分类名称'),
        sort: Number(body.sort) || 999,
        active: true,
      };
      db.categories.push(category);
      await saveDatabase();
      return sendJson(res, 201, { category });
    }
    const id = parts[2];
    if (id && method === 'PUT') {
      const category = db.categories.find((item) => item.id === id);
      if (!category) return sendError(res, 404, '分类不存在');
      if (body.name !== undefined) category.name = assertName(body.name, '分类名称');
      if (body.sort !== undefined) category.sort = Number(body.sort) || 999;
      if (body.active !== undefined) category.active = !!body.active;
      await saveDatabase();
      return sendJson(res, 200, { category });
    }
    if (id && method === 'DELETE') {
      const category = db.categories.find((item) => item.id === id);
      if (!category) return sendError(res, 404, '分类不存在');
      category.active = false;
      await saveDatabase();
      return sendJson(res, 200, { ok: true });
    }
  }

  if (parts[1] === 'tables') {
    const user = requireUser(req, res);
    if (!user) return;
    if (pathname === '/api/tables' && method === 'GET') {
      return sendJson(res, 200, { tables: activeTables() });
    }
    if (!['admin', 'waiter'].includes(user.role)) return sendError(res, 403, '当前账号不能管理桌台');
    const body = await readBody(req);
    if (pathname === '/api/tables' && method === 'POST') {
      const table = {
        id: randomId('table_'),
        name: assertName(body.name, '桌台名称'),
        seats: Number(body.seats) || 4,
        active: true,
      };
      if (db.tables.some((item) => item.active !== false && item.name === table.name)) {
        return sendError(res, 400, '桌台名称已存在');
      }
      db.tables.push(table);
      await saveDatabase();
      return sendJson(res, 201, { table });
    }
    const id = parts[2];
    if (id && method === 'PUT') {
      const table = db.tables.find((item) => item.id === id);
      if (!table) return sendError(res, 404, '桌台不存在');
      if (body.name !== undefined) table.name = assertName(body.name, '桌台名称');
      if (body.seats !== undefined) table.seats = Number(body.seats) || 4;
      if (body.active !== undefined) table.active = !!body.active;
      await saveDatabase();
      return sendJson(res, 200, { table });
    }
    if (id && method === 'DELETE') {
      if (user.role !== 'admin') return sendError(res, 403, '只有管理员可以删除桌台');
      const table = db.tables.find((item) => item.id === id);
      if (!table) return sendError(res, 404, '桌台不存在');
      table.active = false;
      await saveDatabase();
      return sendJson(res, 200, { ok: true });
    }
  }

  if (parts[1] === 'users') {
    const user = requireUser(req, res, ['admin']);
    if (!user) return;
    if (pathname === '/api/users' && method === 'GET') {
      return sendJson(res, 200, { users: db.users.map(publicUser) });
    }
    const body = await readBody(req);
    if (pathname === '/api/users' && method === 'POST') {
      const username = assertName(body.username, '登录账号').toLowerCase();
      if (db.users.some((item) => item.username.toLowerCase() === username)) {
        return sendError(res, 400, '登录账号已存在');
      }
      if (!VALID_ROLES.includes(body.role)) {
        return sendError(res, 400, '请选择有效角色');
      }
      const created = {
        id: randomId('user_'),
        username,
        name: assertName(body.name, '姓名'),
        role: body.role,
        passwordHash: hashPassword(body.password || DEFAULT_PASSWORD),
        mustChangePassword: true,
        active: true,
        createdAt: now(),
      };
      db.users.push(created);
      await saveDatabase();
      return sendJson(res, 201, { user: publicUser(created) });
    }
    const id = parts[2];
    if (id && parts[3] === 'reset-password' && method === 'POST') {
      const target = db.users.find((item) => item.id === id);
      if (!target) return sendError(res, 404, '账号不存在');
      target.passwordHash = hashPassword(DEFAULT_PASSWORD);
      target.mustChangePassword = true;
      await saveDatabase();
      return sendJson(res, 200, { ok: true, message: `密码已重置为 ${DEFAULT_PASSWORD}` });
    }
    if (id && method === 'PUT') {
      const target = db.users.find((item) => item.id === id);
      if (!target) return sendError(res, 404, '账号不存在');
      if (body.username !== undefined) {
        const username = assertName(body.username, '登录账号').toLowerCase();
        if (db.users.some((item) => item.id !== id && item.username.toLowerCase() === username)) {
          return sendError(res, 400, '登录账号已存在');
        }
        target.username = username;
      }
      if (body.name !== undefined) target.name = assertName(body.name, '姓名');
      if (body.role !== undefined) {
        if (!['admin', 'waiter', 'kitchen', 'cashier', 'customer'].includes(body.role)) {
          return sendError(res, 400, '请选择有效角色');
        }
        target.role = body.role;
      }
      if (body.active !== undefined) target.active = !!body.active;
      if (body.password) {
        target.passwordHash = hashPassword(body.password);
        target.mustChangePassword = true;
      }
      await saveDatabase();
      return sendJson(res, 200, { user: publicUser(target) });
    }
    if (id && method === 'DELETE') {
      const target = db.users.find((item) => item.id === id);
      if (!target) return sendError(res, 404, '账号不存在');
      if (target.id === user.id) return sendError(res, 400, '不能停用当前登录账号');
      target.active = false;
      await saveDatabase();
      return sendJson(res, 200, { ok: true });
    }
  }

  if (parts[1] === 'orders') {
    const user = requireUser(req, res);
    if (!user) return;
    const id = parts[2];

    if (pathname === '/api/orders' && method === 'GET') {
      let list = [...db.orders].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      if (user.role === 'customer') {
        list = list.filter((order) => order.createdBy === user.id);
      }
      const status = query.get('status');
      const date = query.get('date');
      const table = query.get('table');
      if (status === 'open') list = list.filter((order) => order.status === 'open');
      if (status === 'paid') list = list.filter((order) => order.status === 'paid');
      if (status === 'cancelled') list = list.filter((order) => order.status === 'cancelled');
      if (date) list = list.filter((order) => String(order.createdAt).slice(0, 10) === date);
      if (table) list = list.filter((order) => order.tableName === table || order.type === table);
      return sendJson(res, 200, { orders: list.map(enrichOrder) });
    }

    if (pathname === '/api/orders' && method === 'POST') {
      if (!['admin', 'waiter', 'customer'].includes(user.role)) return sendError(res, 403, '当前账号不能点菜');
      const body = await readBody(req);
      const type = body.type === 'takeout' ? 'takeout' : 'dinein';
      const table = type === 'dinein'
        ? db.tables.find((item) => item.id === body.tableId && item.active !== false)
        : null;
      if (type === 'dine-in' || type === 'dinein') {
        if (!table) return sendError(res, 400, '请选择有效桌台');
      }
      const items = normalizeItems(body.items);
      const order = {
        id: randomId('order_'),
        code: nextOrderCode(),
        type,
        tableId: table ? table.id : null,
        tableName: table ? table.name : String(body.tableName || '外卖').slice(0, 30),
        customerCount: Math.max(1, Number(body.customerCount) || 1),
        remark: String(body.remark || '').slice(0, 200),
        items,
        discount: 0,
        status: 'open',
        paymentMethod: '',
        waiter: user.name,
        createdBy: user.id,
        createdByName: user.name,
        cashier: '',
        createdAt: now(),
        updatedAt: now(),
        paidAt: '',
      };
      db.orders.push(order);
      await saveDatabase();
      triggerAutoPrint(order, 'kitchen', printSettings().autoOnOrder);
      return sendJson(res, 201, { order: enrichOrder(order) });
    }

    if (!id) return sendError(res, 404, '接口不存在');
    const order = db.orders.find((item) => item.id === id);
    if (!order) return sendError(res, 404, '订单不存在');
    if (user.role === 'customer' && order.createdBy !== user.id) {
      return sendError(res, 403, '只能查看自己的订单');
    }

    if (method === 'GET') {
      return sendJson(res, 200, { order: enrichOrder(order) });
    }

    if (pathname === `${'/api/orders/' + id + '/items'}` && method === 'POST') {
      if (!['admin', 'waiter', 'customer'].includes(user.role)) return sendError(res, 403, '当前账号不能加菜');
      if (user.role === 'customer' && order.createdBy !== user.id) {
        return sendError(res, 403, '只能给自己的订单加菜');
      }
      if (order.status !== 'open') return sendError(res, 400, '该订单已结账或取消');
      const body = await readBody(req);
      const newItems = normalizeItems(body.items);
      order.items.push(...newItems);
      order.updatedAt = now();
      await saveDatabase();
      triggerAutoPrint({ ...order, items: newItems }, 'kitchen', printSettings().autoOnAddItems);
      return sendJson(res, 200, { order: enrichOrder(order) });
    }

    const itemMatch = pathname.match(/^\/api\/orders\/([^/]+)\/items\/([^/]+)$/);
    if (itemMatch && (method === 'PATCH' || method === 'DELETE')) {
      if (!['admin', 'waiter', 'kitchen'].includes(user.role)) return sendError(res, 403, '当前账号不能修改菜品状态');
      const item = order.items.find((entry) => entry.id === itemMatch[2]);
      if (!item) return sendError(res, 404, '菜品不存在');
      if (method === 'DELETE') {
        if (order.status !== 'open') return sendError(res, 400, '订单已结束，无法修改');
        item.status = 'cancelled';
      } else {
        const body = await readBody(req);
        if (body.status !== undefined) {
          if (!['new', 'cooking', 'served', 'cancelled'].includes(body.status)) {
            return sendError(res, 400, '无效的菜品状态');
          }
          item.status = body.status;
        }
        if (body.quantity !== undefined) {
          const quantity = Number(body.quantity);
          if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 999) {
            return sendError(res, 400, '菜品数量无效');
          }
          item.quantity = quantity;
        }
      }
      order.updatedAt = now();
      await saveDatabase();
      return sendJson(res, 200, { order: enrichOrder(order) });
    }

    if (pathname === `/api/orders/${id}/cancel` && method === 'POST') {
      if (!['admin', 'waiter'].includes(user.role)) return sendError(res, 403, '当前账号不能取消订单');
      if (order.status !== 'open') return sendError(res, 400, '该订单已不能取消');
      order.status = 'cancelled';
      order.cancelledAt = now();
      order.cancelledBy = user.id;
      await saveDatabase();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/orders' && method === 'GET') {
      return sendJson(res, 200, { orders: db.orders.map(enrichOrder) });
    }

    if (pathname === `/api/orders/${id}` && method === 'GET') {
      return sendJson(res, 200, { order: enrichOrder(order) });
    }

    if (pathname === `/api/orders/${id}` && method === 'POST') {
      if (!['admin', 'waiter', 'customer'].includes(user.role)) return sendError(res, 403, '当前账号不能点菜');
      if (user.role === 'customer' && order.createdBy !== user.id) {
        return sendError(res, 403, '只能给自己的订单加菜');
      }
      if (!order || order.status !== 'open') return sendError(res, 404, '订单不存在或已结账');
      const body = await readBody(req);
      const addedItems = normalizeItems(body.items);
      order.items.push(...addedItems);
      order.updatedAt = now();
      await saveDatabase();
      triggerAutoPrint({ ...order, items: addedItems }, 'kitchen', printSettings().autoOnAddItems);
      return sendJson(res, 200, { order: enrichOrder(order) });
    }

    if (pathname === `/api/orders/${id}/checkout` && method === 'POST') {
      if (!['admin', 'cashier'].includes(user.role)) return sendError(res, 403, '只有收银员可以结账');
      if (!order || order.status !== 'open') return sendError(res, 404, '订单不存在或已结账');
      const body = await readBody(req);
      const totals = calcTotals(order);
      const discount = round2(Number(body.discount) || 0);
      if (discount < 0 || discount > totals.subtotal) return sendError(res, 400, '优惠金额无效');
      const methodName = String(body.paymentMethod || 'cash');
      if (!['cash', 'wechat', 'alipay', 'card', 'other'].includes(methodName)) {
        return sendError(res, 400, '请选择支付方式');
      }
      const payable = round2(Math.max(0, totals.total - discount));
      const paidAmountRaw = Number(body.paidAmount);
      const paidAmount = Number.isFinite(paidAmountRaw) && paidAmountRaw > 0 ? round2(paidAmountRaw) : null;
      const change = paidAmount === null ? 0 : round2(Math.max(0, paidAmount - payable));
      order.discount = discount;
      order.paymentMethod = methodName;
      order.paidAmount = paidAmount;
      order.change = change;
      order.remark = String(body.remark || '').slice(0, 200);
      order.cashier = user.id;
      order.cashierName = user.name;
      order.paidAt = now();
      order.status = 'paid';
      order.updatedAt = now();
      await saveDatabase();
      triggerAutoPrint(order, 'receipt', printSettings().autoOnCheckout);
      return sendJson(res, 200, { order: enrichOrder(order) });
    }
  }

  if (pathname === '/api/kitchen' && method === 'GET') {
    const user = requireUser(req, res);
    if (!user) return;
    const items = [];
    for (const order of db.orders) {
      if (order.status !== 'open') continue;
      for (const item of order.items) {
        if (item.status !== 'new' && item.status !== 'cooking') continue;
        items.push({
          ...item,
          orderId: order.id,
          orderCode: order.code,
          tableName: (db.tables.find((table) => table.id === order.tableId) || {}).name || order.tableName || '',
          orderCreatedAt: order.createdAt,
        });
      }
    }
    items.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return sendJson(res, 200, { items });
  }

  if (parts[1] === 'reports') {
    const user = requireUser(req, res, ['admin', 'cashier']);
    if (!user) return;
    const date = query.get('date') || new Date().toISOString().slice(0, 10);
    const paidOnDate = db.orders.filter((order) => order.status === 'paid' && String(order.paidAt || '').slice(0, 10) === date);
    const revenue = round2(paidOnDate.reduce((sum, order) => sum + calcTotals(order).total, 0));
    const openOrders = db.orders.filter((order) => order.status === 'open');
    const kitchenItems = openOrders.reduce(
      (sum, order) => sum + order.items.filter((item) => item.status === 'new' || item.status === 'cooking').length,
      0
    );
    const dishMap = new Map();
    for (const order of paidOnDate) {
      for (const item of order.items) {
        if (item.status === 'cancelled') continue;
        const key = item.name;
        const current = dishMap.get(key) || { name: key, quantity: 0, revenue: 0 };
        current.quantity += Number(item.quantity);
        current.revenue = round2(current.revenue + Number(item.price) * Number(item.quantity));
        dishMap.set(key, current);
      }
    }
    const topDishes = [...dishMap.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 8);

    if (pathname === '/api/reports/summary' && method === 'GET') {
      return sendJson(res, 200, {
        date,
        revenue,
        orderCount: paidOnDate.length,
        avgOrder: paidOnDate.length ? round2(revenue / paidOnDate.length) : 0,
        openOrderCount: openOrders.length,
        kitchenItemCount: kitchenItems,
        topDishes,
      });
    }

    if (pathname === '/api/reports/daily' && method === 'GET') {
      const days = Math.min(Math.max(Number(query.get('days')) || 7, 1), 31);
      const result = [];
      for (let offset = days - 1; offset >= 0; offset -= 1) {
        const day = new Date();
        day.setDate(day.getDate() - offset);
        const key = [
          day.getFullYear(),
          String(day.getMonth() + 1).padStart(2, '0'),
          String(day.getDate()).padStart(2, '0'),
        ].join('-');
        const orders = db.orders.filter(
          (order) => order.status === 'paid' && String(order.paidAt || '').slice(0, 10) === key
        );
        result.push({
          date: key,
          revenue: round2(orders.reduce((sum, order) => sum + calcTotals(order).total, 0)),
          orders: orders.length,
        });
      }
      return sendJson(res, 200, { data: result });
    }
  }

  if (pathname === '/api/uploads' && method === 'POST') {
    const user = requireUser(req, res, ['admin']);
    if (!user) return;
    const body = await readBody(req);
    const dataUrl = String(body.dataUrl || '');
    const match = dataUrl.match(/^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) return sendError(res, 400, '请上传 JPG、PNG、WebP 或 GIF 图片');
    const mimeType = match[1].toLowerCase();
    const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
    if (!buffer.length) return sendError(res, 400, '图片内容为空');
    if (buffer.length > 2 * 1024 * 1024) return sendError(res, 400, '图片大小不能超过 2MB');
    const extensions = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
    const magic = {
      jpg: [0xff, 0xd8, 0xff],
      png: [0x89, 0x50, 0x4e, 0x47],
      webp: [0x52, 0x49, 0x46, 0x46],
      gif: [0x47, 0x49, 0x46],
    };
    const ext = extensions[mimeType];
    if (!magic[ext].every((byte, index) => buffer[index] === byte)) {
      return sendError(res, 400, '图片格式不正确');
    }
    await fsp.mkdir(UPLOAD_DIR, { recursive: true });
    const filename = `${randomId('img_')}.${ext}`;
    await fsp.writeFile(path.join(UPLOAD_DIR, filename), buffer);
    return sendJson(res, 201, { url: `/uploads/${filename}`, size: buffer.length });
  }

  if (pathname === '/api/print/printers' && method === 'GET') {
    const user = requireUser(req, res, ['admin']);
    if (!user) return;
    if (process.platform !== 'win32') {
      return sendJson(res, 200, { printers: [], note: '打印机列表仅在 Windows 服务器上可读取' });
    }
    try {
      const result = await runPrintScript('', 'list');
      const printers = result.output.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
      return sendJson(res, 200, { printers });
    } catch (error) {
      return sendJson(res, 200, { printers: [], note: error.message });
    }
  }

  if (pathname === '/api/print/status' && method === 'GET') {
    const user = requireUser(req, res, ['admin', 'waiter', 'cashier', 'kitchen']);
    if (!user) return;
    return sendJson(res, 200, {
      pending: printState.pending,
      lastResult: printState.lastResult,
      history: printState.history,
      settings: printSettings(),
    });
  }

  if (pathname === '/api/print/test' && method === 'POST') {
    const user = requireUser(req, res, ['admin']);
    if (!user) return;
    const body = await readBody(req);
    const kind = body.kind === 'kitchen' ? 'kitchen' : 'receipt';
    const sampleOrder = {
      code: 'TEST-' + Date.now().toString().slice(-6),
      type: 'dinein',
      tableName: 'A01',
      customerCount: 2,
      waiter: user.name,
      cashierName: user.name,
      paymentMethod: 'cash',
      paidAmount: 100,
      change: 12,
      createdAt: now(),
      paidAt: now(),
      items: [
        { name: '测试菜品一', price: 38, quantity: 2, status: 'new', note: '少辣' },
        { name: '测试菜品二', price: 12, quantity: 1, status: 'new', note: '' },
      ],
      discount: 0,
      createdBy: user.id,
    };
    const job = buildPrintJob(sampleOrder, kind);
    try {
      const result = await enqueuePrint(job);
      return sendJson(res, 200, { ok: true, job, output: result.output || '' });
    } catch (error) {
      return sendError(res, 500, `打印失败：${error.message}`);
    }
  }

  const printOrderMatch = pathname.match(/^\/api\/print\/orders\/([^/]+)$/);
  if (printOrderMatch && method === 'POST') {
    const user = requireUser(req, res, ['admin', 'waiter', 'cashier']);
    if (!user) return;
    const order = db.orders.find((item) => item.id === printOrderMatch[1]);
    if (!order) return sendError(res, 404, '订单不存在');
    const body = await readBody(req);
    const kind = body.kind === 'receipt' ? 'receipt' : 'kitchen';
    const job = buildPrintJob(order, kind);
    const result = await enqueuePrint(job);
    return sendJson(res, 200, { ok: true, job, result: result.output || '' });
  }

  if (pathname === '/api/settings' && method === 'GET') {
    const user = requireUser(req, res);
    if (!user) return;
    return sendJson(res, 200, { settings: db.settings });
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const user = requireUser(req, res, ['admin']);
    if (!user) return;
    const body = await readBody(req);
    if (body.restaurantName !== undefined) db.settings.restaurantName = assertName(body.restaurantName, '店铺名称');
    if (body.serviceRate !== undefined) db.settings.serviceRate = Number(body.serviceRate) || 0;
    if (body.taxRate !== undefined) db.settings.taxRate = Number(body.taxRate) || 0;
    if (body.receiptFooter !== undefined) db.settings.receiptFooter = String(body.receiptFooter || '').slice(0, 100);
    if (body.currency !== undefined) db.settings.currency = String(body.currency || '¥').slice(0, 4);
    if (body.print && typeof body.print === 'object') {
      const patch = body.print;
      const target = db.settings.print;
      if (patch.enabled !== undefined) target.enabled = !!patch.enabled;
      if (patch.mode !== undefined) target.mode = ['windows', 'network'].includes(patch.mode) ? patch.mode : 'windows';
      if (patch.printerName !== undefined) target.printerName = String(patch.printerName || '').trim().slice(0, 120);
      if (patch.host !== undefined) target.host = String(patch.host || '').trim().slice(0, 120);
      if (patch.port !== undefined) target.port = Math.min(65535, Math.max(1, Number(patch.port) || 9100));
      if (patch.paperWidth !== undefined) target.paperWidth = Number(patch.paperWidth) === 58 ? 58 : 80;
      if (patch.copies !== undefined) target.copies = Math.min(5, Math.max(1, Number(patch.copies) || 1));
      if (patch.autoOnOrder !== undefined) target.autoOnOrder = !!patch.autoOnOrder;
      if (patch.autoOnAddItems !== undefined) target.autoOnAddItems = !!patch.autoOnAddItems;
      if (patch.autoOnCheckout !== undefined) target.autoOnCheckout = !!patch.autoOnCheckout;
    }
    await saveDatabase();
    return sendJson(res, 200, { settings: db.settings });
  }

  if (pathname === '/api/admin/backup' && method === 'POST') {
    const user = requireUser(req, res, ['admin']);
    if (!user) return;
    const filename = await backupDatabase('manual');
    return sendJson(res, 200, { ok: true, filename });
  }

  return sendError(res, 404, '接口不存在');
}

async function serveStatic(req, res, pathname) {
  let relative;
  try {
    relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    return sendError(res, 400, '请求地址无效');
  }
  const target = path.normalize(path.join(PUBLIC_DIR, relative));
  if (!target.startsWith(PUBLIC_DIR + path.sep)) {
    return sendError(res, 403, '禁止访问');
  }
  try {
    const stat = await fsp.stat(target);
    if (!stat.isFile()) throw new Error('not a file');
    const ext = path.extname(target).toLowerCase();
    const content = await fsp.readFile(target);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Content-Length': content.length,
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('页面不存在');
  }
}

async function serveUpload(req, res, pathname) {
  let name;
  try {
    name = path.basename(decodeURIComponent(pathname.slice('/uploads/'.length)));
  } catch {
    return sendError(res, 400, '请求地址无效');
  }
  if (!/^[A-Za-z0-9_]+\.(jpg|png|webp|gif)$/.test(name)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('图片不存在');
  }
  try {
    const target = path.join(UPLOAD_DIR, name);
    const content = await fsp.readFile(target);
    const ext = path.extname(name).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=86400',
      'Content-Length': content.length,
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('图片不存在');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname, url.searchParams);
    } else if (pathname.startsWith('/uploads/')) {
      await serveUpload(req, res, pathname);
    } else {
      await serveStatic(req, res, pathname);
    }
  } catch (error) {
    log(`请求处理失败：${error.stack || error.message}`);
    if (!res.headersSent) sendError(res, 500, error.message || '服务器内部错误');
    else res.end();
  }
});

async function start() {
  await loadDatabase();
  await migrateDatabase();
  await backupDatabase('start');
  server.listen(PORT, HOST, () => {
    log('点菜系统已启动');
    log(`本机访问：http://localhost:${PORT}`);
    for (const ip of getLocalIPs()) {
      log(`局域网访问：http://${ip}:${PORT}`);
    }
    log(`数据文件：${DB_FILE}`);
    log('按 Ctrl+C 停止服务');
  });
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用。请关闭占用程序，或设置 PORT 环境变量后重试。`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

process.on('SIGINT', () => {
  log('正在停止服务...');
  server.close(() => process.exit(0));
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});

start().catch((error) => {
  console.error('启动失败：', error);
  process.exit(1);
});
