const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');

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
  { id: 'control', name: 'ห้องประกาศจากศูนย์', short: 'ประกาศศูนย์', description: 'ประกาศข่าวสารจากศูนย์ควบคุม' }
];
const channelMap = new Map(CHANNELS.map(c => [c.id, c]));
const members = new Map(); // socket.id -> { name, channel }
const talkers = new Map(); // channel -> socket.id

app.use(express.json({ limit: '64kb' }));
app.use(express.static('public'));

// Admin authentication uses secrets stored in Render environment variables.
// No default password is shipped in source code.
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'RVRADMIN';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET;
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const loginAttempts = new Map();

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${signature}`;
}
function verifySession(token) {
  if (!token || !ADMIN_SESSION_SECRET) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(parts[0]).digest();
  let supplied;
  try { supplied = Buffer.from(parts[1], 'base64url'); } catch { return null; }
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (payload.exp < Date.now() || payload.user !== ADMIN_USERNAME) return null;
    return payload;
  } catch { return null; }
}
function requireAdmin(req, res, next) {
  const token = req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('rvr_admin='))
    ?.slice('rvr_admin='.length);
  const session = verifySession(token);
  if (!session) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบผู้ดูแล' });
  req.admin = session;
  next();
}
function getAdminMembers() {
  return [...members.entries()].map(([socketId, member]) => ({
    socketId, name: member.name, channel: member.channel,
    transmitting: talkers.get(member.channel) === socketId
  }));
}
app.get('/admin', (req, res) => res.sendFile(__dirname + '/public/admin.html'));
app.get('/api/admin/session', (req, res) => {
  const token = req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('rvr_admin='))
    ?.slice('rvr_admin='.length);
  const session = verifySession(token);
  res.json({ authenticated: !!session, username: session?.user || null });
});
app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_PASSWORD || !ADMIN_SESSION_SECRET) {
    return res.status(503).json({ error: 'ผู้ดูแลระบบยังไม่ได้ตั้งค่า ADMIN_PASSWORD และ ADMIN_SESSION_SECRET ใน Render' });
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const attempt = loginAttempts.get(ip) || { count: 0, until: now + 10 * 60 * 1000 };
  if (now > attempt.until) { attempt.count = 0; attempt.until = now + 10 * 60 * 1000; }
  if (attempt.count >= 8) return res.status(429).json({ error: 'ลองเข้าสู่ระบบมากเกินไป กรุณารอ 10 นาที' });
  const usernameOk = safeEqual(req.body?.username || '', ADMIN_USERNAME);
  const passwordOk = safeEqual(req.body?.password || '', ADMIN_PASSWORD);
  if (!usernameOk || !passwordOk) {
    attempt.count += 1; loginAttempts.set(ip, attempt);
    return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  }
  loginAttempts.delete(ip);
  const token = signSession({ user: ADMIN_USERNAME, exp: now + ADMIN_SESSION_TTL_MS });
  res.setHeader('Set-Cookie', `rvr_admin=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_TTL_MS / 1000}`);
  res.json({ ok: true, username: ADMIN_USERNAME });
});
app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'rvr_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/admin/overview', requireAdmin, (req, res) => {
  res.json({
    system: 'RVR TAPEE POC 139038',
    online: members.size,
    transmitting: [...talkers.entries()].map(([channel, socketId]) => ({
      channel, member: members.get(socketId)?.name || 'ไม่ทราบชื่อ'
    })),
    channels: CHANNELS.map(channel => ({ ...channel, online: countInChannel(channel.id) })),
    members: getAdminMembers()
  });
});
app.post('/api/admin/kick', requireAdmin, (req, res) => {
  const socketId = String(req.body?.socketId || '');
  const target = members.get(socketId);
  if (!target) return res.status(404).json({ error: 'ไม่พบสมาชิกหรือสมาชิกออกจากระบบแล้ว' });
  const socket = io.sockets.sockets.get(socketId);
  if (socket) {
    socket.emit('admin-removed', { message: 'ผู้ดูแลระบบนำคุณออกจากห้องสื่อสาร' });
    socket.disconnect(true);
  }
  res.json({ ok: true });
});
app.post('/api/admin/broadcast', requireAdmin, (req, res) => {
  const message = String(req.body?.message || '').trim().slice(0, 500);
  if (!message) return res.status(400).json({ error: 'กรุณากรอกข้อความประกาศ' });
  const announcement = { message, by: ADMIN_USERNAME, at: new Date().toISOString() };
  io.emit('admin-announcement', announcement);
  res.json({ ok: true, announcement });
});
app.post('/api/admin/release-ptt', requireAdmin, (req, res) => {
  const channel = String(req.body?.channel || '');
  if (!channelMap.has(channel)) return res.status(400).json({ error: 'ไม่พบห้องสื่อสาร' });
  const socketId = talkers.get(channel);
  if (socketId) {
    const member = members.get(socketId);
    talkers.delete(channel);
    io.to(channel).emit('ptt-status', { id: socketId, name: member?.name || '', status: 'RECEIVING' });
    io.to(socketId).emit('ptt-denied', { reason: 'ผู้ดูแลระบบยุติการส่งสัญญาณ' });
  }
  res.json({ ok: true });
});
app.get('/', (req, res) => res.sendFile(__dirname + '/public/radio.html'));
app.get('/status', (req, res) => res.json({
  system: 'RVR TAPEE POC', room: MAIN_ROOM, status: 'ONLINE', service: 'PUSH TO TALK',
  channels: CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) }))
}));
app.get('/api/channels', (req, res) => res.json(CHANNELS.map(c => ({ ...c, online: countInChannel(c.id) }))));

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
    const name = String(data?.name || 'สมาชิก RVR').trim().slice(0, 40) || 'สมาชิก RVR';
    leaveChannel(socket);
    const existing = roster(channel);
    members.set(socket.id, { name, channel });
    socket.join(channel);
    socket.emit('room-joined', { room: channel, name, socketId: socket.id, members: existing, online: existing.length + 1 });
    socket.to(channel).emit('member-joined', { id: socket.id, name, online: existing.length + 1 });
    io.to(channel).emit('channel-count', { channel, online: existing.length + 1 });
  });

  socket.on('leave-room', () => leaveChannel(socket));
  socket.on('ptt-start', () => {
    const member = members.get(socket.id);
    if (!member) return;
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

  socket.on('webrtc-offer', data => relayToPeer(socket, 'webrtc-offer', data, 'offer'));
  socket.on('webrtc-answer', data => relayToPeer(socket, 'webrtc-answer', data, 'answer'));
  socket.on('ice-candidate', data => relayToPeer(socket, 'ice-candidate', data, 'candidate'));
  socket.on('disconnect', () => leaveChannel(socket));
});

server.listen(PORT, '0.0.0.0', () => console.log(`RVR TAPEE POC listening on ${PORT}`));
