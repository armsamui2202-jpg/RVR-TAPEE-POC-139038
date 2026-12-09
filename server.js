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
  if (!CHANNELS.some(c => c.id === dept.channelId)) CHANNELS.push({
    id: dept.channelId, name: dept.name, short: dept.name.slice(0, 16),
    description: `ห้องสื่อสารประจำ${dept.name}`, departmentId: dept.id
  });
}
const channelMap = new Map(CHANNELS.map(c => [c.id, c]));
const memberProfiles = new Map(); // socket.id -> { level, departmentId }
const LEVELS = [
  { level: 1, name: 'สมาชิกทั่วไป' },
  { level: 2, name: 'อาสาแจ้งเหตุ' },
  { level: 3, name: 'หัวหน้าหน่วย' },
  { level: 4, name: 'ผู้ดูแลห้อง' },
  { level: 5, name: 'ผู้ดูแลระบบ' },
  { level: 6, name: 'SUPER ADMIN' }
];
const members = new Map(); // socket.id -> { name, channel }
const talkers = new Map(); // channel -> socket.id
const chatHistory = new Map(); // channel -> recent messages (in-memory)

app.use(express.json());
app.use(express.static('public'));
app.get('/', (req, res) => res.sendFile(__dirname + '/public/radio.html'));
app.get('/status', (req, res) => res.json({
  system: 'RVR TAPEE POC', room: MAIN_ROOM, status: 'ONLINE', service: 'PUSH TO TALK',
  channels: CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) }))
}));
app.get('/api/channels', (req, res) => res.json(CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) }))));
app.get('/api/departments', (req, res) => res.json(departments));
app.get('/api/levels', (req, res) => res.json(LEVELS));
function requireAdmin(req, res, next) {
  const configured = process.env.RVR_ADMIN_KEY;
  if (!configured) return res.status(503).json({ error: 'ยังไม่ได้ตั้งค่า RVR_ADMIN_KEY ใน Environment ของเซิร์ฟเวอร์' });
  if (req.get('x-admin-key') !== configured) return res.status(401).json({ error: 'รหัสผู้ดูแลระบบไม่ถูกต้อง' });
  next();
}
function broadcastChannels() {
  io.emit('channels', CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) })));
}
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
  if (!Number.isInteger(level) || level < 1 || level > 6) return res.status(400).json({ error: 'ระดับต้องอยู่ระหว่าง 1 ถึง 6' });
  if (departmentId !== null && departmentId !== '' && !departments.some(d => d.id === departmentId)) return res.status(400).json({ error: 'ไม่พบหน่วยงานที่เลือก' });
  memberProfiles.set(req.params.socketId, { level, departmentId: departmentId || null });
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

  socket.on('admin-authenticate', (data, ack) => {
    const configured = process.env.RVR_ADMIN_KEY;
    const ok = !!configured && typeof data?.key === 'string' && data.key === configured;
    socket.data.isAdmin = ok;
    if (typeof ack === 'function') ack({ ok, error: ok ? null : 'รหัส ADMIN ไม่ถูกต้องหรือยังไม่ได้ตั้งค่า' });
  });

  socket.on('join-room', data => {
    const channel = typeof data?.channel === 'string' && channelMap.has(data.channel) ? data.channel : MAIN_ROOM;
    if (channel === 'control' && !socket.data.isAdmin) {
      socket.emit('room-error', { error: 'ห้อง CONTROL จำกัดเฉพาะ ADMIN กรุณายืนยันสิทธิ์ผู้ดูแลก่อน' });
      return;
    }
    const name = String(data?.name || 'สมาชิก RVR').trim().slice(0, 40) || 'สมาชิก RVR';
    leaveChannel(socket);
    const existing = roster(channel);
    members.set(socket.id, { name, channel });
    if (!memberProfiles.has(socket.id)) memberProfiles.set(socket.id, { level: 1, departmentId: null });
    socket.join(channel);
    socket.emit('room-joined', { room: channel, name, socketId: socket.id, members: existing, online: existing.length + 1, profile: memberProfiles.get(socket.id), history: chatHistory.get(channel) || [] });
    socket.to(channel).emit('member-joined', { id: socket.id, name, online: existing.length + 1 });
    io.to(channel).emit('channel-count', { channel, online: existing.length + 1 });
  });

  socket.on('chat-send', data => {
    const member = members.get(socket.id);
    if (!member) return;
    const text = typeof data?.text === 'string' ? data.text.trim().slice(0, 2000) : '';
    const image = typeof data?.image === 'string' ? data.image : '';
    if (!text && !image) return;
    if (image && (!/^data:image\/(png|jpeg|webp);base64,/.test(image) || image.length > 1400000)) {
      socket.emit('chat-error', { error: 'รูปภาพต้องเป็น PNG/JPG/WEBP และมีขนาดไม่เกินประมาณ 1 MB' });
      return;
    }
    const item = { id: `${Date.now()}-${socket.id}`, name: member.name, text, image, at: new Date().toISOString() };
    const history = chatHistory.get(member.channel) || [];
    history.push(item);
    while (history.length > 100) history.shift();
    chatHistory.set(member.channel, history);
    io.to(member.channel).emit('chat-message', item);
  });

  socket.on('leave-room', () => leaveChannel(socket));
  socket.on('ptt-start', () => {
    const member = members.get(socket.id);
    if (!member || member.channel === 'music') return;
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
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) return;
    } catch { return; }
    io.to('music').emit('music-state', { action: 'play', url, title: String(data?.title || 'เพลงจากสมาชิก').slice(0, 100), by: member.name });
  });
  socket.on('music-control', data => {
    const member = members.get(socket.id);
    if (!member || member.channel !== 'music') return;
    if (!['pause', 'resume', 'stop'].includes(data?.action)) return;
    io.to('music').emit('music-state', { action: data.action, by: member.name });
  });

  socket.on('webrtc-offer', data => relayToPeer(socket, 'webrtc-offer', data, 'offer'));
  socket.on('webrtc-answer', data => relayToPeer(socket, 'webrtc-answer', data, 'answer'));
  socket.on('ice-candidate', data => relayToPeer(socket, 'ice-candidate', data, 'candidate'));
  socket.on('disconnect', () => leaveChannel(socket));
});

server.listen(PORT, '0.0.0.0', () => console.log(`RVR TAPEE POC listening on ${PORT}`));
