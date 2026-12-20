'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dbPath = path.join(__dirname, 'data', 'database.json');

if (!fs.existsSync(dbPath)) {
  console.error('找不到数据文件：' + dbPath);
  process.exit(1);
}

const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
const admin = db.users.find((user) => user.username === 'admin');

if (!admin) {
  console.error('未找到 admin 账号，无法重置。');
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync('123456', salt, 64).toString('hex');
admin.passwordHash = salt + ':' + hash;
admin.mustChangePassword = true;
admin.active = true;
db.updatedAt = new Date().toISOString();

const backupPath = path.join(__dirname, 'data', 'backups', 'database-before-reset-' + Date.now() + '.json');
fs.mkdirSync(path.dirname(backupPath), { recursive: true });
fs.copyFileSync(dbPath, backupPath);
fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), 'utf8');

console.log('admin 密码已重置为：123456');
console.log('重置前的数据已备份到：' + backupPath);
console.log('请重新启动服务并登录修改密码。');
