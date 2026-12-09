# RVR TAPEE POC 139038 — Server Update

## Included
- Main channel `139038` and five subchannels: incident, fire, rescue, coordination, control.
- Per-channel member roster and online counts.
- PTT floor control: only one member may transmit in a channel at a time.
- Targeted WebRTC offer/answer/ICE signaling between members in the same channel.
- Client-side buffering for ICE candidates that arrive before the remote description.
- Responsive Thai radio interface; root URL (`/`) opens the radio screen.

## Run locally
1. Install Node.js 18 or newer.
2. In this folder run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000`.

Microphone access requires HTTPS in production (or localhost during local testing). For reliable audio across mobile networks, configure a TURN server in `public/radio.html`; the included public STUN server alone cannot guarantee connectivity on every carrier or NAT.

## Deploy to Render
- Build command: `npm install`
- Start command: `npm start`
- Environment: Node
- Keep the service on a persistent web service (not a static site).

## Important operational note
This is a mesh WebRTC design: every participant sends audio directly to other participants in the same channel. It is suitable for a small group test, but bandwidth and device load rise as the number of simultaneous members grows. For larger deployments, use an SFU media server and a TURN service. The PTT lock is in-memory and resets when the server restarts; multiple server instances require shared state (for example Redis).


## RVR MUSIC ROOM (รุ่นปรับปรุง)
- เพิ่มห้อง `music` สำหรับฟังเพลงออนไลน์ แยกจากห้องวิทยุ
- ห้องเพลงไม่ขอสิทธิ์ไมโครโฟนและไม่อนุญาต PTT
- สมาชิกในห้องเดียวกันได้รับคำสั่งเล่น/หยุดเพลงผ่าน Socket.IO
- ใช้ URL ไฟล์เสียงหรือสตรีม HTTP(S) ที่ได้รับอนุญาตและรองรับการเล่นในเบราว์เซอร์
- บางเบราว์เซอร์อาจต้องให้ผู้ใช้แตะปุ่มเล่นเพื่ออนุญาตเสียง

## V2 — Music, Department & Level Administration
- `/admin.html` หน้าแอดมินสำหรับจัดการ Department และระดับสมาชิกออนไลน์
- เพิ่ม Department แล้วสร้างห้องวิทยุประจำหน่วยให้อัตโนมัติ
- ป้องกันการลบหน่วยงานหลัก และไม่ให้ลบหน่วยงานที่ยังมีสมาชิกออนไลน์
- กำหนดระดับสมาชิก LEVEL 1–6 และสังกัดหน่วยงานให้สมาชิกออนไลน์
- ตั้งค่า Environment Variable `RVR_ADMIN_KEY` เป็นรหัสลับผู้ดูแลระบบก่อนใช้งาน
- ตั้งค่า `RVR_DATA_DIR` เป็นโฟลเดอร์บน Persistent Disk ของ Render เช่น `/var/data` เพื่อเก็บรายการ Department ข้ามการ deploy
- หากไม่ตั้ง Persistent Disk ข้อมูล Department ที่สร้างใหม่อาจหายเมื่อ Render รีสตาร์ตหรือ deploy ใหม่
- หมายเหตุ: ระดับสมาชิกในรุ่นนี้เป็นโปรไฟล์ของการเชื่อมต่อที่ออนไลน์อยู่ ยังไม่ใช่บัญชีสมาชิกถาวร; ระบบบัญชี/รหัสผ่านและการยืนยันตัวตนต้องพัฒนาต่อก่อนเปิดใช้จริง

## การอัปเดตฟังก์ชันแชทและสิทธิ์ ADMIN (รุ่นปรับปรุง)
- เพิ่มแชทข้อความแยกตามห้อง และเก็บประวัติล่าสุดในหน่วยความจำของเซิร์ฟเวอร์ (สูงสุด 100 ข้อความต่อห้อง; รีสตาร์ตแล้วประวัติจะเริ่มใหม่)
- เพิ่มส่งภาพ PNG/JPG/WEBP ขนาดไม่เกินประมาณ 1 MB ผ่านแชท
- ป้องกันการเข้าห้อง `control` จากสมาชิกทั่วไป โดยต้องยืนยัน `RVR_ADMIN_KEY` ผ่าน Socket.IO ก่อน
- ตั้งค่า Environment บน Render: `RVR_ADMIN_KEY` เป็นรหัสลับที่คาดเดายาก ห้ามเผยแพร่ให้สมาชิกทั่วไป
- สมาชิกทั่วไปยังไม่ต้องสมัครสมาชิกหรือสร้างบัญชี

หมายเหตุ: การส่งภาพในรุ่นนี้เป็นการส่งผ่าน Socket.IO และเก็บในประวัติชั่วคราว ไม่ใช่คลังภาพถาวร; TURN server ยังต้องตั้งค่าแยกหากเครือข่ายมือถือบางรายเชื่อมต่อเสียงแบบ P2P ไม่สำเร็จ


## RVR TAPEE POC V2 interface update
- Updated the mobile interface to a dark navy/red RVR TAPEE theme.
- The landing screen now focuses on selecting a communication room.
- Each room opens a separate room screen with callsign entry, PTT, online members, and room chat.
- Added a leave-room action so members can return to the room list cleanly.
- Existing server-side room chat, image sending, PTT signaling, and admin-only CONTROL authentication are retained.
