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

app.use(express.json({ limit: '22mb' }));
app.use(express.static(path.join(__dirname, 'public')));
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

  socket.on('join-room', data => {
    const channel = typeof data?.channel === 'string' && channelMap.has(data.channel) ? data.channel : MAIN_ROOM;
    const name = String(data?.name || 'สมาชิก RVR').trim().slice(0, 40) || 'สมาชิก RVR';
    leaveChannel(socket);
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
