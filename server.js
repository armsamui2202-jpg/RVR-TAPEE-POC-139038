const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : '*', methods: ['GET', 'POST'] },
  pingInterval: 25000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const MAIN_ROOM = '139038';
const CHANNELS = [
  { id: '139038', name: '139038 ศูนย์กลาง', short: 'ศูนย์กลาง', description: 'ศูนย์วิทยุอาสา TAPEE สุราษฎร์ธานี' },
  { id: 'incident', name: 'ห้องแจ้งเหตุ', short: 'แจ้งเหตุ', description: 'รับแจ้งเหตุและรายงานสถานการณ์' },
  { id: 'fire', name: 'ห้องอาสาดับเพลิง', short: 'อาสาดับเพลิง', description: 'ประสานงานอาสาดับเพลิง' },
  { id: 'rescue', name: 'ห้องกู้ภัย', short: 'กู้ภัย', description: 'ประสานงานช่วยเหลือและกู้ภัย' },
  { id: 'coordination', name: 'ห้องประสานงาน', short: 'ประสานงาน', description: 'ประสานกำลังและหน่วยปฏิบัติการ' },
  { id: 'control', name: 'ห้องประกาศจากศูนย์', short: 'ประกาศศูนย์', description: 'ประกาศข่าวสารจากศูนย์ควบคุม' },
  { id: 'music', name: 'RVR MUSIC ROOM', short: 'ฟังเพลง', description: 'ห้องฟังเพลงออนไลน์ แยกจากระบบ PTT', type: 'music' }
];
const DEFAULT_DEPARTMENTS = [
  { id: 'center', name: 'ศูนย์กลาง RVR TAPEE', channelId: '139038' },
  { id: 'incident-dept', name: 'ฝ่ายอาสาแจ้งเหตุ', channelId: 'incident' },
  { id: 'fire-dept', name: 'ฝ่ายอาสาดับเพลิง', channelId: 'fire' },
  { id: 'rescue-dept', name: 'ฝ่ายกู้ภัย', channelId: 'rescue' },
  { id: 'coord-dept', name: 'ฝ่ายประสานงาน', channelId: 'coordination' },
  { id: 'control-dept', name: 'ฝ่ายตอบโต้ภัยพิบัติ', channelId: 'control' }
];
const DATA_DIR = process.env.RVR_DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'departments.json');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const ROOMS_FILE = path.join(DATA_DIR, 'rooms.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.json');
const MUSIC_DIR = path.join(process.env.RVR_UPLOAD_DIR || DATA_DIR, 'music');
const MAX_MUSIC_BYTES = 15 * 1024 * 1024;
let musicState = { action: 'stop', sourceType: 'audio', videoId: '', url: '', title: '', by: '', position: 0, startedAt: 0 };
function loadDepartments() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : DEFAULT_DEPARTMENTS;
  } catch { return DEFAULT_DEPARTMENTS; }
}
let departments = loadDepartments();
function saveDepartments() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(departments, null, 2));
}
for (const dept of departments) {
  if (!CHANNELS.some(c => c.id === dept.channelId)) CHANNELS.push({ id: dept.channelId, name: dept.name, short: dept.name.slice(0, 16), description: `ห้องสื่อสารประจำ${dept.name}`, departmentId: dept.id });
}
const customRooms = loadJson(ROOMS_FILE, []);
for (const room of customRooms) { if (room?.id && !CHANNELS.some(c=>c.id===room.id)) CHANNELS.push(room); }
const channelMap = new Map(CHANNELS.map(c => [c.id, c]));
const memberProfiles = new Map(); // socket.id -> { level, departmentId }
const LEVELS = [
  { level: 1, name: 'สมาชิกทั่วไป' }, { level: 2, name: 'อาสาแจ้งเหตุ' },
  { level: 3, name: 'อาสาสมัครประจำ' }, { level: 4, name: 'อาสาสมัครอาวุโส' },
  { level: 5, name: 'หัวหน้าชุด' }, { level: 6, name: 'หัวหน้าห้อง' },
  { level: 7, name: 'ผู้ช่วยแอดมิน' }, { level: 8, name: 'แอดมิน' },
  { level: 9, name: 'ผู้ดูแลระบบอาวุโส' }, { level: 10, name: 'SUPER ADMIN' }
];
const crypto = require('crypto');
let accounts = loadJson(ACCOUNTS_FILE, []);
let auditLog = loadJson(AUDIT_FILE, []);
const socketAccounts = new Map();
function loadJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function saveJson(file, value) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2)); }
function audit(actor, action, target, detail='') { auditLog.unshift({ at: new Date().toISOString(), actor, action, target, detail }); auditLog = auditLog.slice(0, 500); saveJson(AUDIT_FILE, auditLog); }
function hashPassword(password, salt=crypto.randomBytes(16).toString('hex')) { const hash=crypto.scryptSync(String(password), salt, 64).toString('hex'); return {salt, hash}; }
function verifyPassword(password, a) { if(!a?.salt || !a?.passwordHash) return false; const h=crypto.scryptSync(String(password), a.salt, 64); return crypto.timingSafeEqual(h, Buffer.from(a.passwordHash,'hex')); }
function publicAccount(a) { const {passwordHash, salt, ...safe}=a; return safe; }
const members = new Map(); // socket.id -> { name, channel }
const talkers = new Map(); // channel -> socket.id

app.use(express.json({ limit: '22mb' }));
app.use(express.static(path.join(__dirname, 'public')));
// Explicit admin dashboard route
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/admin.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
fs.mkdirSync(MUSIC_DIR, { recursive: true });
app.use('/media/music', express.static(MUSIC_DIR, { fallthrough: false, setHeaders(res) { res.setHeader('Cache-Control', 'public, max-age=86400'); } }));
app.get('/', (req, res) => res.sendFile(__dirname + '/public/radio.html'));
app.get('/status', (req, res) => res.json({
  system: 'RVR TAPEE POC', room: MAIN_ROOM, status: 'ONLINE', service: 'PUSH TO TALK',
  channels: CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) }))
}));
app.get('/api/channels', (req, res) => res.json(CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) }))));
app.get('/api/departments', (req, res) => res.json(departments));
app.get('/api/music/library', (req, res) => {
  try {
    const songs = fs.readdirSync(MUSIC_DIR).filter(name => name.toLowerCase().endsWith('.mp3')).map(name => {
      const stat = fs.statSync(path.join(MUSIC_DIR, name));
      return { id: name, title: name.replace(/^[a-f0-9-]+__/, '').replace(/\.mp3$/i, '').replace(/[_-]+/g, ' '), url: `/media/music/${encodeURIComponent(name)}`, size: stat.size };
    }).sort((a,b) => a.title.localeCompare(b.title, 'th'));
    res.json(songs);
  } catch { res.json([]); }
});
app.post('/api/admin/music/upload', requireAdmin, (req, res) => {
  const title = String(req.body?.title || 'เพลง RVR').trim().slice(0, 90);
  const data = String(req.body?.data || '');
  const match = data.match(/^data:audio\/(?:mpeg|mp3);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return res.status(400).json({ error: 'กรุณาเลือกไฟล์ MP3 ที่ถูกต้อง' });
  const buffer = Buffer.from(match[1], 'base64');
  if (!buffer.length || buffer.length > MAX_MUSIC_BYTES) return res.status(413).json({ error: 'ไฟล์ต้องมีขนาดไม่เกิน 15 MB' });
  const isMp3 = buffer.subarray(0, 3).toString() === 'ID3' || (buffer.length > 1 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
  if (!isMp3) return res.status(400).json({ error: 'เนื้อหาไฟล์ไม่ใช่ MP3 ที่ถูกต้อง' });
  const safeTitle = title.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().replace(/\s+/g, '_').slice(0, 70) || 'เพลง_RVR';
  const filename = `${require('crypto').randomUUID()}__${safeTitle}.mp3`;
  fs.writeFileSync(path.join(MUSIC_DIR, filename), buffer, { flag: 'wx' });
  res.status(201).json({ success: true, song: { id: filename, title, url: `/media/music/${encodeURIComponent(filename)}`, size: buffer.length } });
});
app.delete('/api/admin/music/:id', requireAdmin, (req, res) => {
  const id = path.basename(String(req.params.id || ''));
  if (!id.toLowerCase().endsWith('.mp3')) return res.status(400).json({ error: 'ไฟล์ไม่ถูกต้อง' });
  const target = path.join(MUSIC_DIR, id);
  if (!fs.existsSync(target)) return res.status(404).json({ error: 'ไม่พบเพลง' });
  if (musicState.url === `/media/music/${encodeURIComponent(id)}`) {
    musicState = { action: 'stop', url: '', title: '', by: '', position: 0, startedAt: 0 };
    io.to('music').emit('music-state', musicState);
  }
  fs.unlinkSync(target);
  res.json({ success: true });
});
app.get('/api/levels', (req, res) => res.json(LEVELS));
app.get('/api/admin/accounts', requireAdmin, (req,res)=>res.json(accounts.map(publicAccount)));
app.get('/api/admin/audit', requireAdmin, (req,res)=>res.json(auditLog.slice(0,100)));
app.post('/api/admin/accounts', requireAdmin, (req,res)=>{
  const memberId=String(req.body?.memberId||'').trim().toUpperCase().slice(0,30); const name=String(req.body?.name||'').trim().slice(0,80); const password=String(req.body?.password||''); const level=Number(req.body?.level||1);
  if(!/^[A-Z0-9_-]{3,30}$/.test(memberId)||name.length<2||password.length<8||!Number.isInteger(level)||level<1||level>10) return res.status(400).json({error:'กรอกรหัสสมาชิก ชื่อ รหัสผ่านอย่างน้อย 8 ตัว และ Level 1–10 ให้ถูกต้อง'});
  if(accounts.some(a=>a.memberId===memberId)) return res.status(409).json({error:'รหัสสมาชิกนี้มีแล้ว'});
  const hp=hashPassword(password); const a={id:crypto.randomUUID(),memberId,name,level,photoUrl:String(req.body?.photoUrl||'').slice(0,500),roomIds:Array.isArray(req.body?.roomIds)?req.body.roomIds.filter(id=>channelMap.has(id)):[],active:true,pttBlocked:false,createdAt:new Date().toISOString(),salt:hp.salt,passwordHash:hp.hash}; accounts.push(a); saveJson(ACCOUNTS_FILE,accounts); audit('admin','ACCOUNT_CREATE',memberId); res.status(201).json(publicAccount(a));
});
app.patch('/api/admin/accounts/:id', requireAdmin, (req,res)=>{ const a=accounts.find(x=>x.id===req.params.id); if(!a)return res.status(404).json({error:'ไม่พบบัญชี'}); const b=req.body||{}; if(b.name!==undefined)a.name=String(b.name).trim().slice(0,80); if(b.level!==undefined){const n=Number(b.level);if(!Number.isInteger(n)||n<1||n>10)return res.status(400).json({error:'Level ต้องอยู่ระหว่าง 1–10'});a.level=n;} if(b.photoUrl!==undefined)a.photoUrl=String(b.photoUrl).slice(0,500); if(b.roomIds!==undefined)a.roomIds=Array.isArray(b.roomIds)?b.roomIds.filter(id=>channelMap.has(id)):[]; if(b.active!==undefined)a.active=!!b.active; if(b.pttBlocked!==undefined)a.pttBlocked=!!b.pttBlocked; if(b.password){if(String(b.password).length<8)return res.status(400).json({error:'รหัสผ่านต้องมีอย่างน้อย 8 ตัว'});const hp=hashPassword(b.password);a.salt=hp.salt;a.passwordHash=hp.hash;} saveJson(ACCOUNTS_FILE,accounts); audit('admin','ACCOUNT_UPDATE',a.memberId,JSON.stringify({level:a.level,active:a.active,pttBlocked:a.pttBlocked})); if(a.pttBlocked||!a.active) forceStopAccount(a.id); res.json(publicAccount(a)); });
app.delete('/api/admin/accounts/:id', requireAdmin, (req,res)=>{const a=accounts.find(x=>x.id===req.params.id);if(!a)return res.status(404).json({error:'ไม่พบบัญชี'});accounts=accounts.filter(x=>x.id!==a.id);saveJson(ACCOUNTS_FILE,accounts);audit('admin','ACCOUNT_DELETE',a.memberId);forceStopAccount(a.id);res.json({success:true});});
app.post('/api/member/register',(req,res)=>{
  const memberId=String(req.body?.memberId||'').trim().toUpperCase().slice(0,30);
  const name=String(req.body?.name||'').trim().slice(0,80);
  const password=String(req.body?.password||'');
  const photoUrl=String(req.body?.photoUrl||'').trim().slice(0,500);
  if(!/^[A-Z0-9_-]{3,30}$/.test(memberId)) return res.status(400).json({error:'รหัสสมาชิกต้องเป็น A-Z, 0-9, _ หรือ - จำนวน 3–30 ตัว'});
  if(name.length<2) return res.status(400).json({error:'กรุณากรอกชื่ออย่างน้อย 2 ตัวอักษร'});
  if(password.length<8) return res.status(400).json({error:'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร'});
  if(photoUrl && !/^https:\/\//i.test(photoUrl)) return res.status(400).json({error:'รูปโปรไฟล์ต้องเป็นลิงก์ HTTPS'});
  if(accounts.some(a=>a.memberId===memberId)) return res.status(409).json({error:'รหัสสมาชิกนี้ถูกใช้แล้ว'});
  if(accounts.some(a=>a.name.toLowerCase()===name.toLowerCase())) return res.status(409).json({error:'ชื่อนี้มีบัญชีแล้ว กรุณาใช้ชื่ออื่นหรือติดต่อผู้ดูแล'});
  const hp=hashPassword(password);
  const a={id:crypto.randomUUID(),memberId,name,level:1,photoUrl,roomIds:[MAIN_ROOM],active:false,pttBlocked:false,approvalPending:true,createdAt:new Date().toISOString(),salt:hp.salt,passwordHash:hp.hash};
  accounts.push(a);saveJson(ACCOUNTS_FILE,accounts);audit('self-register','ACCOUNT_REGISTER',memberId,'รอผู้ดูแลอนุมัติ');
  res.status(201).json({success:true,message:'สมัครสมาชิกสำเร็จ กรุณารอผู้ดูแลระบบอนุมัติบัญชีก่อนเข้าสู่ระบบ',member:{memberId,name,level:1,approvalPending:true}});
});
app.post('/api/member/login',(req,res)=>{
  const key=String(req.body?.login||'').trim().toUpperCase();
  const a=accounts.find(x=>x.memberId===key||x.name.toUpperCase()===key);
  if(!a||!verifyPassword(req.body?.password,a))return res.status(401).json({error:'ชื่อหรือรหัสสมาชิก หรือรหัสผ่านไม่ถูกต้อง'});
  if(!a.active)return res.status(403).json({error:'บัญชีสมัครแล้ว แต่ยังรอผู้ดูแลระบบอนุมัติ กรุณาติดต่อแอดมิน'});
  const token=crypto.randomBytes(32).toString('hex');memberTokens.set(token,a.id);res.json({token,member:publicAccount(a)});
});
const memberTokens = new Map();
app.get('/api/member/me',(req,res)=>{const token=String(req.get('authorization')||'').replace(/^Bearer\s+/i,'');const a=accounts.find(x=>x.id===memberTokens.get(token));if(!a||!a.active)return res.status(401).json({error:'กรุณาเข้าสู่ระบบใหม่'});res.json(publicAccount(a));});
function requireAdmin(req, res, next) {
  const configured = process.env.RVR_ADMIN_KEY;
  if (!configured) return res.status(503).json({ error: 'ยังไม่ได้ตั้งค่า RVR_ADMIN_KEY ใน Environment ของเซิร์ฟเวอร์' });
  if (req.get('x-admin-key') !== configured) return res.status(401).json({ error: 'รหัสผู้ดูแลระบบไม่ถูกต้อง' });
  next();
}
function broadcastChannels() {
  io.emit('channels', CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) })));
}
app.post('/api/admin/rooms', requireAdmin, (req,res)=>{ const name=String(req.body?.name||'').trim().slice(0,60); const description=String(req.body?.description||'').trim().slice(0,160); if(name.length<2)return res.status(400).json({error:'ชื่อห้องสั้นเกินไป'}); const id='room-'+crypto.randomUUID().slice(0,8); const room={id,name,short:name.slice(0,16),description,online:0,custom:true}; CHANNELS.push(room);customRooms.push(room);saveJson(ROOMS_FILE,customRooms);channelMap.set(id,room);broadcastChannels();audit('admin','ROOM_CREATE',id,name);res.status(201).json(room); });
app.patch('/api/admin/rooms/:id', requireAdmin, (req,res)=>{const c=channelMap.get(req.params.id);if(!c)return res.status(404).json({error:'ไม่พบห้อง'});if(req.body?.name)c.name=String(req.body.name).trim().slice(0,60);if(req.body?.description!==undefined)c.description=String(req.body.description).slice(0,160);c.short=c.name.slice(0,16);const ri=customRooms.findIndex(x=>x.id===c.id);if(ri>=0)customRooms[ri]=c;saveJson(ROOMS_FILE,customRooms);broadcastChannels();audit('admin','ROOM_UPDATE',c.id,c.name);res.json(c);});
app.delete('/api/admin/rooms/:id', requireAdmin, (req,res)=>{const id=req.params.id;if(id===MAIN_ROOM||['incident','fire','rescue','coordination','control','music'].includes(id))return res.status(403).json({error:'ไม่อนุญาตให้ลบห้องระบบหลัก'});if(!channelMap.has(id))return res.status(404).json({error:'ไม่พบห้อง'});if(countInChannel(id))return res.status(409).json({error:'ยังมีสมาชิกอยู่ในห้อง'});CHANNELS.splice(CHANNELS.findIndex(c=>c.id===id),1);const ri=customRooms.findIndex(x=>x.id===id);if(ri>=0)customRooms.splice(ri,1);saveJson(ROOMS_FILE,customRooms);channelMap.delete(id);departments=departments.filter(d=>d.channelId!==id);saveDepartments();accounts.forEach(a=>a.roomIds=(a.roomIds||[]).filter(x=>x!==id));saveJson(ACCOUNTS_FILE,accounts);broadcastChannels();audit('admin','ROOM_DELETE',id);res.json({success:true});});
function forceStopAccount(accountId){for(const [sid,aid] of socketAccounts){if(aid!==accountId)continue;const m=members.get(sid);if(m&&talkers.get(m.channel)===sid){talkers.delete(m.channel);io.to(m.channel).emit('ptt-status',{id:sid,name:m.name,status:'RECEIVING',forced:true});io.to(sid).emit('ptt-denied',{reason:'สิทธิ์ PTT ถูกระงับโดยผู้ดูแล'});}}}
app.post('/api/admin/departments', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (name.length < 2) return res.status(400).json({ error: 'กรุณาระบุชื่อหน่วยงานอย่างน้อย 2 ตัวอักษร' });
  if (departments.some(d => d.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: 'มีหน่วยงานชื่อนี้แล้ว' });
  const id = `dept-${Date.now().toString(36)}`;
  const channelId = id;
  const dept = { id, name, channelId };
  departments.push(dept);
  CHANNELS.push({ id: channelId, name: `ห้อง${name}`, short: name.slice(0, 16), description: `ห้องสื่อสารประจำ${name}`, departmentId: id });
  channelMap.set(channelId, CHANNELS[CHANNELS.length - 1]);
  saveDepartments();
  broadcastChannels();
  res.status(201).json({ department: dept, channel: channelMap.get(channelId) });
});
app.delete('/api/admin/departments/:id', requireAdmin, (req, res) => {
  const dept = departments.find(d => d.id === req.params.id);
  if (!dept) return res.status(404).json({ error: 'ไม่พบหน่วยงาน' });
  if (['center','incident-dept','fire-dept','rescue-dept','coord-dept','control-dept'].includes(dept.id)) return res.status(403).json({ error: 'ไม่อนุญาตให้ลบหน่วยงานหลักของระบบ' });
  if (countInChannel(dept.channelId) > 0) return res.status(409).json({ error: 'ยังมีสมาชิกอยู่ในห้อง กรุณาย้ายสมาชิกออกก่อนลบ' });
  departments = departments.filter(d => d.id !== dept.id);
  const idx = CHANNELS.findIndex(c => c.id === dept.channelId);
  if (idx >= 0) CHANNELS.splice(idx, 1);
  channelMap.delete(dept.channelId);
  saveDepartments();
  broadcastChannels();
  res.json({ success: true });
});
app.get('/api/admin/members', requireAdmin, (req, res) => {
  const online = [];
  for (const [socketId, member] of members) {
    const profile = memberProfiles.get(socketId) || { level: 1, departmentId: null };
    online.push({ socketId, name: member.name, channel: member.channel, ...profile });
  }
  res.json(online);
});
app.patch('/api/admin/members/:socketId', requireAdmin, (req, res) => {
  const member = members.get(req.params.socketId);
  if (!member) return res.status(404).json({ error: 'สมาชิกไม่ได้ออนไลน์หรือหมดการเชื่อมต่อแล้ว' });
  const current = memberProfiles.get(req.params.socketId) || { level: 1, departmentId: null };
  const level = req.body?.level === undefined ? current.level : Number(req.body.level);
  const departmentId = req.body?.departmentId === undefined ? current.departmentId : req.body.departmentId;
  if(req.body?.pttBlocked!==undefined){current.pttBlocked=!!req.body.pttBlocked;memberProfiles.set(req.params.socketId,current);const aid=socketAccounts.get(req.params.socketId);const acc=accounts.find(a=>a.id===aid);if(acc){acc.pttBlocked=current.pttBlocked;saveJson(ACCOUNTS_FILE,accounts);if(acc.pttBlocked)forceStopAccount(acc.id);}}
  if (!Number.isInteger(level) || level < 1 || level > 10) return res.status(400).json({ error: 'ระดับต้องอยู่ระหว่าง 1 ถึง 10' });
  if (departmentId !== null && departmentId !== '' && !departments.some(d => d.id === departmentId)) return res.status(400).json({ error: 'ไม่พบหน่วยงานที่เลือก' });
  memberProfiles.set(req.params.socketId, { ...current, level, departmentId: departmentId || null });
  io.to(req.params.socketId).emit('member-profile', memberProfiles.get(req.params.socketId));
  res.json({ socketId: req.params.socketId, ...memberProfiles.get(req.params.socketId) });
});

function countInChannel(channel) {
  let count = 0;
  for (const member of members.values()) if (member.channel === channel) count++;
  return count;
}
function roster(channel) {
  const result = [];
  for (const [id, member] of members) if (member.channel === channel) result.push({ id, name: member.name });
  return result;
}
function leaveChannel(socket) {
  const member = members.get(socket.id);
  if (!member) return;
  const channel = member.channel;
  if (talkers.get(channel) === socket.id) {
    talkers.delete(channel);
    io.to(channel).emit('ptt-status', { id: socket.id, name: member.name, status: 'RECEIVING' });
  }
  socket.to(channel).emit('member-left', { id: socket.id, name: member.name, online: Math.max(0, countInChannel(channel) - 1) });
  socket.leave(channel);
  members.delete(socket.id);
  memberProfiles.delete(socket.id);
  socketAccounts.delete(socket.id);
  io.to(channel).emit('channel-count', { channel, online: countInChannel(channel) });
}
function relayToPeer(socket, event, data, field) {
  const target = data && data.to;
  if (!target || typeof target !== 'string') return;
  const sender = members.get(socket.id);
  const receiver = members.get(target);
  if (!sender || !receiver || sender.channel !== receiver.channel) return;
  io.to(target).emit(event, { from: socket.id, [field]: data[field] });
}

io.on('connection', socket => {
  socket.emit('channels', CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) })));

  socket.on('join-room', data => {
    const channel = typeof data?.channel === 'string' && channelMap.has(data.channel) ? data.channel : MAIN_ROOM;
    const account = data?.token ? accounts.find(a=>a.id===memberTokens.get(String(data.token)) && a.active) : null;
    if(data?.token && !account){ socket.emit('join-denied',{reason:'บัญชีไม่ถูกต้องหรือถูกระงับ'}); return; }
    if(account && Array.isArray(account.roomIds) && account.roomIds.length && !account.roomIds.includes(channel)){socket.emit('join-denied',{reason:'บัญชีนี้ไม่ได้รับอนุญาตให้เข้าห้องนี้'});return;}
    const name = account ? account.name : (String(data?.name || 'สมาชิก RVR').trim().slice(0, 40) || 'สมาชิก RVR');
    leaveChannel(socket);
    if(account){socketAccounts.set(socket.id,account.id);memberProfiles.set(socket.id,{level:account.level,memberId:account.memberId,photoUrl:account.photoUrl,pttBlocked:account.pttBlocked});}
    const existing = roster(channel);
    members.set(socket.id, { name, channel });
    if (!memberProfiles.has(socket.id)) memberProfiles.set(socket.id, { level: 1, departmentId: null });
    socket.join(channel);
    socket.emit('room-joined', { room: channel, name, socketId: socket.id, members: existing, online: existing.length + 1, profile: memberProfiles.get(socket.id) });
    socket.to(channel).emit('member-joined', { id: socket.id, name, online: existing.length + 1 });
    io.to(channel).emit('channel-count', { channel, online: existing.length + 1 });
    if (channel === 'music') socket.emit('music-state', { ...musicState, syncAt: Date.now() });
  });

  socket.on('leave-room', () => leaveChannel(socket));
  socket.on('ptt-start', () => {
    const member = members.get(socket.id);
    if (!member || member.channel === 'music') return;
    const aid=socketAccounts.get(socket.id); const account=accounts.find(a=>a.id===aid); const profile=memberProfiles.get(socket.id)||{};
    if(!account){socket.emit('ptt-denied',{reason:'กรุณาเข้าสู่ระบบสมาชิกก่อนใช้ PTT'});return;}
    if(!account.active || account.pttBlocked || profile.pttBlocked){socket.emit('ptt-denied',{reason:'บัญชีนี้ถูกระงับสิทธิ์ PTT'});return;}
    const current = talkers.get(member.channel);
    if (current && current !== socket.id) {
      socket.emit('ptt-denied', { reason: 'มีสมาชิกท่านอื่นกำลังพูด กรุณารอสักครู่' });
      return;
    }
    talkers.set(member.channel, socket.id);
    io.to(member.channel).emit('ptt-status', { id: socket.id, name: member.name, status: 'TRANSMITTING' });
    socket.emit('ptt-granted', { channel: member.channel });
  });
  socket.on('ptt-stop', () => {
    const member = members.get(socket.id);
    if (!member || talkers.get(member.channel) !== socket.id) return;
    talkers.delete(member.channel);
    io.to(member.channel).emit('ptt-status', { id: socket.id, name: member.name, status: 'RECEIVING' });
  });

  socket.on('music-play', data => {
    const member = members.get(socket.id);
    if (!member || member.channel !== 'music') return;
    const url = typeof data?.url === 'string' ? data.url.trim() : '';
    const sourceType = data?.sourceType === 'youtube' ? 'youtube' : 'audio';
    let videoId = '';
    try {
      const parsed = new URL(url, 'https://rvr.local');
      if (!['http:', 'https:'].includes(parsed.protocol)) return;
      if (sourceType === 'youtube') {
        const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
        if (host === 'youtu.be') videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
        else if (['youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
          if (parsed.pathname === '/watch') videoId = parsed.searchParams.get('v') || '';
          else videoId = (parsed.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/) || [])[1] || '';
        }
        if (!/^[\w-]{11}$/.test(videoId)) return;
      } else if (url.startsWith('/media/music/')) {
        const file = path.basename(decodeURIComponent(parsed.pathname.split('/').pop()));
        if (!file.toLowerCase().endsWith('.mp3') || !fs.existsSync(path.join(MUSIC_DIR, file))) return;
      } else if (!/^https:\/\//i.test(url)) return;
    } catch { return; }
    musicState = { action: 'play', sourceType, videoId, url, title: String(data?.title || 'เพลงจากสมาชิก').slice(0, 100), by: member.name, position: 0, startedAt: Date.now() };
    io.to('music').emit('music-state', { ...musicState, syncAt: Date.now() });
  });
  socket.on('music-control', data => {
    const member = members.get(socket.id);
    if (!member || member.channel !== 'music') return;
    const action = data?.action;
    if (!['pause', 'resume', 'stop'].includes(action)) return;
    const now = Date.now();
    if (action === 'pause' && musicState.action === 'play') {
      musicState.position += Math.max(0, (now - musicState.startedAt) / 1000);
      musicState.action = 'pause'; musicState.startedAt = 0;
    } else if (action === 'resume' && ['pause', 'play'].includes(musicState.action)) {
      musicState.action = 'play'; musicState.startedAt = now;
    } else if (action === 'stop') {
      musicState = { action: 'stop', sourceType: 'audio', videoId: '', url: '', title: '', by: member.name, position: 0, startedAt: 0 };
    }
    io.to('music').emit('music-state', { ...musicState, by: member.name, syncAt: now });
  });

  socket.on('webrtc-offer', data => relayToPeer(socket, 'webrtc-offer', data, 'offer'));
  socket.on('webrtc-answer', data => relayToPeer(socket, 'webrtc-answer', data, 'answer'));
  socket.on('ice-candidate', data => relayToPeer(socket, 'ice-candidate', data, 'candidate'));
  socket.on('disconnect', () => leaveChannel(socket));
});

server.listen(PORT, '0.0.0.0', () => console.log(`RVR TAPEE POC listening on ${PORT}`));
