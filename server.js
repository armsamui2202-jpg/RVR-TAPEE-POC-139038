const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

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

app.use(express.json());
app.use(express.static('public'));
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
