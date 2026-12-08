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


## คลังเพลงและการเล่นพร้อมกัน (Music Library Sync)
- ผู้ดูแลเข้าสู่ `/admin.html` ด้วย `RVR_ADMIN_KEY` แล้วอัปโหลด MP3 ได้สูงสุด 15 MB ต่อไฟล์
- ตั้ง `RVR_DATA_DIR=/var/data` บน Render และผูก Persistent Disk ที่ `/var/data` เพื่อเก็บคลังเพลงและข้อมูลหน่วยงานข้ามการ deploy
- สมาชิกเข้าห้อง `RVR MUSIC ROOM` แล้วเลือกเพลงจากคลัง กดเล่น/หยุดชั่วคราว/หยุดได้
- เซิร์ฟเวอร์ส่งสถานะเพลงและเวลาเริ่ม/ตำแหน่งเพลงให้สมาชิกใหม่ เพื่อซิงก์ตำแหน่งการเล่นโดยประมาณ
- เบราว์เซอร์มือถืออาจบล็อก autoplay; สมาชิกอาจต้องแตะปุ่มเล่นบน audio player ครั้งแรกด้วยตนเอง
- ระบบนี้เก็บไฟล์บน Persistent Disk ของเซิร์ฟเวอร์ ไม่ใช่บริการ CDN; จำกัดไฟล์ 15 MB ต่อเพลง


## RVR MUSIC ROOM V2.3 — MP3 + YouTube

- MP3 files uploaded by an administrator are served from `/media/music/` and selected from the music library.
- HTTPS audio URLs must point directly to playable audio media; ordinary web pages and YouTube watch URLs are not audio-file URLs.
- YouTube links (`youtube.com/watch`, `youtu.be`, `/shorts/`, `/embed/`, `/live/`) are played using the official YouTube IFrame Player API, separately from the HTML audio player.
- Shared play/pause/resume/stop state is broadcast to members in the `music` room. Mobile browsers may require each listener to tap the YouTube play button once because autoplay can be blocked.
- Some YouTube videos cannot be embedded due to owner settings, age/region restrictions, or YouTube policy. Use content you have permission to play and embed.
