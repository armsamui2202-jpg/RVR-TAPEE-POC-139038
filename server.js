
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;
const ROOM = "139038";

app.use(express.json());
app.use(express.static("public"));
app.get("/", (req, res) => {
    res.sendFile(__dirname + "/index.html");
});
// เปิดหน้าวิทยุสื่อสาร
app.get("/radio.html", (req, res) => {
    res.sendFile(__dirname + "/radio.html");
});
// ตรวจสอบสถานะระบบ
app.get("/status", (req, res) => {
  res.json({
    system: "RVR TAPEE POC",
    room: ROOM,
    status: "ONLINE",
    service: "PUSH TO TALK"
  });
});

// ระบบวิทยุออนไลน์
io.on("connection", (socket) => {
  console.log("เชื่อมต่อ:", socket.id);

  socket.on("join-room", (data) => {
    socket.join(ROOM);

    socket.emit("room-joined", {
      room: ROOM,
      socketId: socket.id
    });

    socket.to(ROOM).emit("member-joined", {
      id: socket.id,
      name: data?.name || "สมาชิก RVR"
    });
  });

  // กดปุ่มพูด
  socket.on("ptt-start", (data) => {
    socket.to(ROOM).emit("ptt-status", {
      id: socket.id,
      name: data?.name || "สมาชิก RVR",
      status: "TRANSMITTING"
    });
  });

  // ปล่อยปุ่มพูด
  socket.on("ptt-stop", () => {
    socket.to(ROOM).emit("ptt-status", {
      id: socket.id,
      status: "RECEIVING"
    });
  });

  // ส่งสัญญาณ WebRTC สำหรับเสียง
  socket.on("webrtc-offer", (data) => {
    socket.to(ROOM).emit("webrtc-offer", {
      from: socket.id,
      offer: data.offer
    });
  });

  socket.on("webrtc-answer", (data) => {
    socket.to(ROOM).emit("webrtc-answer", {
      from: socket.id,
      answer: data.answer
    });
  });

  socket.on("ice-candidate", (data) => {
    socket.to(ROOM).emit("ice-candidate", {
      from: socket.id,
      candidate: data.candidate
    });
  });

  socket.on("disconnect", () => {
    socket.to(ROOM).emit("member-left", {
      id: socket.id
    });

    console.log("ตัดการเชื่อมต่อ:", socket.id);
  });
});

// เปิดเซิร์ฟเวอร์
server.listen(PORT, "0.0.0.0", () => {
  console.log("--------------------------------");
  console.log("RVR TAPEE POC SERVER ONLINE");
  console.log("ROOM: 139038");
  console.log("PORT: 3000");
  console.log("http://localhost:3000");
  console.log("--------------------------------");
});
