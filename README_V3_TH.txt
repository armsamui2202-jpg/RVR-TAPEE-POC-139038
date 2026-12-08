RVR TAPEE POC 139038 — v3.0 (ต้นแบบพัฒนา)

สิ่งที่เพิ่มในชุดนี้
- Level 1–10
- หน้า Admin ภายในเว็บ/แอปเดียวกันที่ /admin ใช้ RVR_ADMIN_KEY
- สร้าง/แก้ไข/ลบห้องผ่าน API; ห้องระบบหลักถูกป้องกันการลบ
- สร้างบัญชีสมาชิกด้วยรหัสสมาชิก ชื่อ รหัสผ่าน Level และ URL รูปโปรไฟล์
- เข้าสู่ระบบสมาชิกด้วยชื่อหรือรหัสสมาชิก + รหัสผ่าน
- กำหนดสถานะบัญชีและระงับ/ปลดระงับ PTT
- เมื่อระงับ PTT เซิร์ฟเวอร์จะปฏิเสธคำสั่ง PTT และบังคับคืนช่องพูด
- Android WebView เพิ่มตัวเชื่อม BLE PTT-Z01 ผ่าน UUID FFE0/FFE1 และค่า 0x01=กด, 0x00=ปล่อย
- รายการห้องในหน้า radio ดึงจากเซิร์ฟเวอร์แบบไดนามิก

ติดตั้ง/ทดสอบ
1. สำรองระบบเดิมก่อน
2. แตก ZIP เซิร์ฟเวอร์และ deploy โฟลเดอร์ RVR_TAPEE_SERVER ไป Render
3. Build command: npm install / Start command: npm start
4. ตั้ง Environment RVR_ADMIN_KEY เป็นคีย์ผู้ดูแลที่ยาวและเดายาก
5. หากต้องการเก็บบัญชี/ห้องข้ามการ restart หรือ deploy ให้ตั้ง RVR_DATA_DIR ไปยัง Persistent Disk path ของ Render ก่อนเปิดใช้งานจริง
6. เปิด /admin แล้วใส่ RVR_ADMIN_KEY เพื่อจัดการห้องและสมาชิก
7. สร้างบัญชีสมาชิก Level 1–10 จากหน้า Admin แล้วให้สมาชิกล็อกอินที่หน้า radio
8. Android: เปิดโปรเจกต์ RVR_TAPEE_POC_ANDROID ใน Android Studio, Sync Gradle และ Build APK

ข้อจำกัด/สิ่งที่ต้องทดสอบจริง
- ชุดนี้เป็นต้นแบบ v3.0 ยังไม่ได้ผ่านการทดสอบบน Render production หรือกับ BLE PTT-Z01 จริง
- BLE PTT-Z01 แต่ละล็อต/รุ่นอาจใช้ profile หรือ byte payload ต่างกัน ต้องตรวจอุปกรณ์จริงก่อนรับรอง
- Android ต้องอนุญาต Bluetooth Scan/Connect และ Microphone
- iPhone ใช้หน้าเว็บและระบบห้องผ่าน HTTPS ได้ แต่ BLE PTT-Z01 บน iPhone ต้องทำ native iOS app ด้วย CoreBluetooth; ZIP นี้ไม่มี Xcode project จึงยังไม่เปิดใช้ BLE บน iPhone
- External PTT จากแอปอื่นรองรับเฉพาะอุปกรณ์/แอปที่มี API, SDK, HID หรือ event ที่ระบบปฏิบัติการอนุญาต ไม่สามารถควบคุมทุกแอปได้โดยอัตโนมัติ
- ระบบเสียงเดิมเป็น WebRTC mesh และใช้ STUN; TURN จำเป็นต่อการเชื่อมต่อที่เสถียรบนเครือข่ายมือถือหลายประเภท
- ควรทดสอบใน staging ก่อน deploy ทับบริการจริง และตั้ง persistent disk สำหรับข้อมูลสมาชิก
