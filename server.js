const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const {
  db,
  APP_SECRET,
  UPLOADS_DIR,
  hashPassword,
  verifyPassword,
  localDateStr,
  localDateTimeStr,
  addDays,
  normalizeWhatsApp,
  createQrToken,
  getSetting,
  getAllSettings,
  enrichMember,
  generateNextMemberCode
} = require('./db');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const JSQR_PATH = path.join(__dirname, 'node_modules', 'jsqr', 'dist', 'jsQR.js');
const SESSION_COOKIE = 'rf_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendError(res, status, message, extra = {}) {
  sendJson(res, status, { ok: false, error: message, ...extra });
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function signSession(user) {
  const payload = {
    uid: user.id,
    username: user.username,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', APP_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', APP_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    const user = db
      .prepare('SELECT id, username, full_name, role, is_active FROM users WHERE id = ?')
      .get(payload.uid);
    if (!user || !user.is_active) return null;
    return user;
  } catch {
    return null;
  }
}

function getAuthUser(req) {
  const cookies = parseCookies(req);
  return verifySession(cookies[SESSION_COOKIE]);
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Ukuran data terlalu besar (maks 4MB)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Format JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

function savePhotoDataUrl(dataUrl, memberCode) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Format foto harus PNG, JPG, atau WebP');
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 2.5 * 1024 * 1024) {
    throw new Error('Ukuran foto terlalu besar (maksimal 2.5MB)');
  }
  const safeCode = memberCode.replace(/[^A-Za-z0-9_-]/g, '');
  const fileName = `${safeCode}-${Date.now()}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, fileName);
  fs.writeFileSync(fullPath, buf);
  return `/uploads/${fileName}`;
}

function removePhotoIfExists(photoPath) {
  if (!photoPath || !photoPath.startsWith('/uploads/')) return;
  const rel = photoPath.replace(/^\/uploads\//, '');
  const safe = path.basename(rel);
  const full = path.join(UPLOADS_DIR, safe);
  if (fs.existsSync(full)) {
    try {
      fs.unlinkSync(full);
    } catch {
      // ignore cleanup error
    }
  }
}

function computeEndDate(startDate, durationDays) {
  const days = Math.max(1, Number(durationDays) || 30);
  if (days === 1) return startDate;
  return addDays(startDate, days);
}

function parseLocalDateTime(dtStr) {
  // Expected: YYYY-MM-DD HH:mm:ss
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(dtStr || ''));
  if (!m) return new Date(dtStr);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(filePath).pipe(res);
}

async function generateQrDataUrl(qrToken) {
  return QRCode.toDataURL(qrToken, {
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 320,
    color: {
      dark: '#0B1117',
      light: '#FFFFFF'
    }
  });
}

function getMemberWithDetails(id) {
  const row = db.prepare('SELECT * FROM members WHERE id = ?').get(id);
  if (!row) return null;
  return enrichMember(row);
}

function findMemberByCodeOrToken(rawInput) {
  const code = String(rawInput || '').trim();
  if (!code) return null;
  let row = db.prepare('SELECT * FROM members WHERE qr_token = ?').get(code);
  if (!row) {
    row = db.prepare('SELECT * FROM members WHERE UPPER(member_code) = UPPER(?)').get(code);
  }
  return row ? enrichMember(row) : null;
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = req.method.toUpperCase();

    // Static assets (public, vendor, uploads)
    if (method === 'GET' && !pathname.startsWith('/api/')) {
      if (pathname === '/vendor/jsQR.js') {
        return serveStaticFile(res, JSQR_PATH);
      }
      if (pathname.startsWith('/uploads/')) {
        const safeName = path.basename(pathname.slice('/uploads/'.length));
        return serveStaticFile(res, path.join(UPLOADS_DIR, safeName));
      }
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const resolved = path.resolve(PUBLIC_DIR, relPath);
      if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return serveStaticFile(res, resolved);
      }
      return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
    }

    // Auth public routes
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!username || !password) {
        return sendError(res, 400, 'Username dan password wajib diisi');
      }
      const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
        return sendError(res, 401, 'Username atau password salah');
      }
      const token = signSession(user);
      const cookie = `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
      return sendJson(
        res,
        200,
        {
          ok: true,
          user: {
            id: user.id,
            username: user.username,
            full_name: user.full_name,
            role: user.role
          }
        },
        { 'Set-Cookie': cookie }
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const cookie = `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
    }

    // Protected API routes
    const authUser = getAuthUser(req);
    if (!authUser) {
      return sendError(res, 401, 'Sesi login berakhir atau belum login');
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      return sendJson(res, 200, { ok: true, user: authUser });
    }

    if (pathname === '/api/auth/change-password' && method === 'POST') {
      const body = await readJsonBody(req);
      const currentPassword = String(body.current_password || '');
      const newPassword = String(body.new_password || '');
      if (newPassword.length < 4) {
        return sendError(res, 400, 'Password baru minimal 4 karakter');
      }
      const dbUser = db.prepare('SELECT * FROM users WHERE id = ?').get(authUser.id);
      if (!verifyPassword(currentPassword, dbUser.password_hash)) {
        return sendError(res, 400, 'Password saat ini tidak cocok');
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), authUser.id);
      return sendJson(res, 200, { ok: true, message: 'Password berhasil diperbarui' });
    }

    // Dashboard summary
    if (pathname === '/api/dashboard' && method === 'GET') {
      const today = localDateStr();
      const monthPrefix = today.slice(0, 7);
      const threshold = Number(getSetting('expiring_threshold_days', '7')) || 7;
      const allMembers = db.prepare('SELECT * FROM members ORDER BY id DESC').all().map((m) => enrichMember(m, threshold));

      const stats = {
        total_members: allMembers.length,
        active: 0,
        expiring: 0,
        expired: 0,
        inactive: 0,
        checked_in_now: 0,
        checkins_today: 0,
        revenue_today: 0,
        revenue_month: 0
      };

      const checkedInMembers = [];
      const expiringMembers = [];
      const expiredMembers = [];

      for (const m of allMembers) {
        stats[m.effective_status] = (stats[m.effective_status] || 0) + 1;
        if (m.is_checked_in) {
          stats.checked_in_now += 1;
          checkedInMembers.push(m);
        }
        if (m.effective_status === 'expiring') expiringMembers.push(m);
        if (m.effective_status === 'expired') expiredMembers.push(m);
      }

      stats.checkins_today = db
        .prepare('SELECT COUNT(*) AS cnt FROM attendance_logs WHERE substr(check_in_at, 1, 10) = ?')
        .get(today).cnt;

      stats.revenue_today = db
        .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE substr(payment_date, 1, 10) = ?')
        .get(today).total;

      stats.revenue_month = db
        .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE substr(payment_date, 1, 7) = ?')
        .get(monthPrefix).total;

      const recentLogs = db
        .prepare(`
          SELECT a.*, m.member_code, m.full_name, m.photo_path, m.package_name
          FROM attendance_logs a
          JOIN members m ON m.id = a.member_id
          ORDER BY a.id DESC
          LIMIT 10
        `)
        .all();

      return sendJson(res, 200, {
        ok: true,
        today,
        stats,
        checked_in_members: checkedInMembers,
        expiring_members: expiringMembers.slice(0, 8),
        expired_members: expiredMembers.slice(0, 8),
        recent_logs: recentLogs,
        settings: getAllSettings()
      });
    }

    // Packages CRUD
    if (pathname === '/api/packages' && method === 'GET') {
      const rows = db.prepare('SELECT * FROM packages ORDER BY is_active DESC, duration_days ASC').all();
      return sendJson(res, 200, { ok: true, packages: rows });
    }

    if (pathname === '/api/packages' && method === 'POST') {
      if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat mengelola paket');
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const durationDays = Number(body.duration_days);
      const price = Number(body.price);
      const description = String(body.description || '').trim();
      if (!name || !Number.isFinite(durationDays) || durationDays < 1 || !Number.isFinite(price) || price < 0) {
        return sendError(res, 400, 'Nama paket, durasi hari (>=1), dan harga wajib valid');
      }
      const result = db
        .prepare('INSERT INTO packages (name, duration_days, price, description, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
        .run(name, Math.round(durationDays), Math.round(price), description, localDateTimeStr());
      const created = db.prepare('SELECT * FROM packages WHERE id = ?').get(result.lastInsertRowid);
      return sendJson(res, 201, { ok: true, package: created });
    }

    const pkgMatch = /^\/api\/packages\/(\d+)$/.exec(pathname);
    if (pkgMatch) {
      const pkgId = Number(pkgMatch[1]);
      if (method === 'PUT') {
        if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat mengubah paket');
        const existing = db.prepare('SELECT * FROM packages WHERE id = ?').get(pkgId);
        if (!existing) return sendError(res, 404, 'Paket tidak ditemukan');
        const body = await readJsonBody(req);
        const name = String(body.name ?? existing.name).trim();
        const durationDays = Math.max(1, Math.round(Number(body.duration_days ?? existing.duration_days)));
        const price = Math.max(0, Math.round(Number(body.price ?? existing.price)));
        const description = String(body.description ?? existing.description).trim();
        const isActive = body.is_active === undefined ? existing.is_active : body.is_active ? 1 : 0;
        db.prepare('UPDATE packages SET name = ?, duration_days = ?, price = ?, description = ?, is_active = ? WHERE id = ?').run(
          name,
          durationDays,
          price,
          description,
          isActive,
          pkgId
        );
        return sendJson(res, 200, { ok: true, package: db.prepare('SELECT * FROM packages WHERE id = ?').get(pkgId) });
      }
      if (method === 'DELETE') {
        if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat menghapus paket');
        db.prepare('DELETE FROM packages WHERE id = ?').run(pkgId);
        return sendJson(res, 200, { ok: true });
      }
    }

    // Members list & create
    if (pathname === '/api/members' && method === 'GET') {
      const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();
      const filter = (urlObj.searchParams.get('filter') || 'all').trim();
      const threshold = Number(getSetting('expiring_threshold_days', '7')) || 7;
      let members = db.prepare('SELECT * FROM members ORDER BY id DESC').all().map((m) => enrichMember(m, threshold));

      if (search) {
        members = members.filter(
          (m) =>
            m.full_name.toLowerCase().includes(search) ||
            m.member_code.toLowerCase().includes(search) ||
            m.phone_wa.toLowerCase().includes(search) ||
            m.package_name.toLowerCase().includes(search)
        );
      }

      if (filter && filter !== 'all') {
        if (filter === 'checked_in') {
          members = members.filter((m) => m.is_checked_in);
        } else if (filter === 'attention') {
          members = members.filter((m) => m.effective_status === 'expiring' || m.effective_status === 'expired');
        } else {
          members = members.filter((m) => m.effective_status === filter);
        }
      }

      return sendJson(res, 200, { ok: true, members });
    }

    if (pathname === '/api/members' && method === 'POST') {
      const body = await readJsonBody(req);
      const fullName = String(body.full_name || '').trim();
      const phoneWa = normalizeWhatsApp(body.phone_wa);
      const gender = body.gender === 'P' ? 'P' : 'L';
      const packageId = body.package_id ? Number(body.package_id) : null;
      const pkg = packageId ? db.prepare('SELECT * FROM packages WHERE id = ?').get(packageId) : null;

      if (!fullName || !phoneWa) {
        return sendError(res, 400, 'Nama lengkap dan nomor WhatsApp wajib diisi');
      }

      const startDate = /^\d{4}-\d{2}-\d{2}$/.test(body.start_date || '') ? body.start_date : localDateStr();
      const packageName = String(body.package_name || (pkg ? pkg.name : 'Bulanan Reguler')).trim();
      const durationDays = Number(body.duration_days || (pkg ? pkg.duration_days : 30));
      const endDate = /^\d{4}-\d{2}-\d{2}$/.test(body.end_date || '')
        ? body.end_date
        : computeEndDate(startDate, durationDays);

      const memberCode = generateNextMemberCode();
      const qrToken = createQrToken(memberCode);
      const now = localDateTimeStr();

      let photoPath = '';
      if (body.photo_data_url) {
        photoPath = savePhotoDataUrl(body.photo_data_url, memberCode);
      }

      const notes = String(body.notes || '').trim();
      const recordPayment = body.record_payment !== false;
      const amount = Number(body.amount ?? (pkg ? pkg.price : 0));
      const paymentMethod = String(body.payment_method || 'Cash').trim();

      db.exec('BEGIN');
      try {
        const resInsert = db
          .prepare(`
            INSERT INTO members (
              member_code, qr_token, full_name, phone_wa, gender, photo_path,
              package_id, package_name, start_date, end_date, status, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
          `)
          .run(
            memberCode,
            qrToken,
            fullName,
            phoneWa,
            gender,
            photoPath,
            pkg ? pkg.id : null,
            packageName,
            startDate,
            endDate,
            notes,
            now,
            now
          );

        const memberId = resInsert.lastInsertRowid;

        if (recordPayment && Number.isFinite(amount) && amount >= 0) {
          db.prepare(`
            INSERT INTO payments (
              member_id, package_id, package_name, amount, payment_method,
              period_start, period_end, payment_date, recorded_by, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            memberId,
            pkg ? pkg.id : null,
            packageName,
            Math.round(amount),
            paymentMethod,
            startDate,
            endDate,
            now,
            authUser.username,
            'Pendaftaran member baru'
          );
        }
        db.exec('COMMIT');
        const created = getMemberWithDetails(memberId);
        const qrDataUrl = await generateQrDataUrl(created.qr_token);
        return sendJson(res, 201, { ok: true, member: created, qr_data_url: qrDataUrl });
      } catch (err) {
        db.exec('ROLLBACK');
        if (photoPath) removePhotoIfExists(photoPath);
        throw err;
      }
    }

    // Member single / QR / update / delete / renew
    const memberQrMatch = /^\/api\/members\/(\d+)\/qr$/.exec(pathname);
    if (memberQrMatch && method === 'GET') {
      const m = getMemberWithDetails(Number(memberQrMatch[1]));
      if (!m) return sendError(res, 404, 'Member tidak ditemukan');
      const qrDataUrl = await generateQrDataUrl(m.qr_token);
      return sendJson(res, 200, { ok: true, qr_data_url: qrDataUrl, qr_token: m.qr_token });
    }

    const memberRenewMatch = /^\/api\/members\/(\d+)\/renew$/.exec(pathname);
    if (memberRenewMatch && method === 'POST') {
      const memberId = Number(memberRenewMatch[1]);
      const existing = db.prepare('SELECT * FROM members WHERE id = ?').get(memberId);
      if (!existing) return sendError(res, 404, 'Member tidak ditemukan');

      const body = await readJsonBody(req);
      const packageId = body.package_id ? Number(body.package_id) : existing.package_id;
      const pkg = packageId ? db.prepare('SELECT * FROM packages WHERE id = ?').get(packageId) : null;
      const packageName = String(body.package_name || (pkg ? pkg.name : existing.package_name)).trim();
      const durationDays = Math.max(1, Number(body.duration_days || (pkg ? pkg.duration_days : 30)));
      const amount = Math.max(0, Math.round(Number(body.amount ?? (pkg ? pkg.price : 0))));
      const paymentMethod = String(body.payment_method || 'Cash').trim();
      const notes = String(body.notes || 'Perpanjangan membership').trim();
      const today = localDateStr();

      let periodStart = today;
      let periodEnd;
      const extendMode = body.extend_from || 'auto';

      if (extendMode === 'end_date' || (extendMode === 'auto' && existing.end_date >= today)) {
        // Sambung dari tanggal habis sebelumnya
        periodStart = addDays(existing.end_date, 1);
        periodEnd = durationDays === 1 ? periodStart : addDays(existing.end_date, durationDays);
      } else {
        periodStart = today;
        periodEnd = computeEndDate(today, durationDays);
      }

      const nextMemberStart = existing.end_date >= today ? existing.start_date : periodStart;
      const now = localDateTimeStr();

      db.exec('BEGIN');
      try {
        db.prepare(`
          UPDATE members
          SET package_id = ?, package_name = ?, start_date = ?, end_date = ?, status = 'active', updated_at = ?
          WHERE id = ?
        `).run(pkg ? pkg.id : null, packageName, nextMemberStart, periodEnd, now, memberId);

        db.prepare(`
          INSERT INTO payments (
            member_id, package_id, package_name, amount, payment_method,
            period_start, period_end, payment_date, recorded_by, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          memberId,
          pkg ? pkg.id : null,
          packageName,
          amount,
          paymentMethod,
          periodStart,
          periodEnd,
          now,
          authUser.username,
          notes
        );
        db.exec('COMMIT');
        return sendJson(res, 200, { ok: true, member: getMemberWithDetails(memberId) });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }

    const memberIdMatch = /^\/api\/members\/(\d+)$/.exec(pathname);
    if (memberIdMatch) {
      const memberId = Number(memberIdMatch[1]);
      if (method === 'GET') {
        const m = getMemberWithDetails(memberId);
        if (!m) return sendError(res, 404, 'Member tidak ditemukan');
        const qrDataUrl = await generateQrDataUrl(m.qr_token);
        const attendance = db
          .prepare('SELECT * FROM attendance_logs WHERE member_id = ? ORDER BY id DESC LIMIT 20')
          .all(memberId);
        const payments = db
          .prepare('SELECT * FROM payments WHERE member_id = ? ORDER BY id DESC LIMIT 20')
          .all(memberId);
        return sendJson(res, 200, { ok: true, member: m, qr_data_url: qrDataUrl, attendance, payments });
      }

      if (method === 'PUT') {
        const existing = db.prepare('SELECT * FROM members WHERE id = ?').get(memberId);
        if (!existing) return sendError(res, 404, 'Member tidak ditemukan');
        const body = await readJsonBody(req);

        const fullName = String(body.full_name ?? existing.full_name).trim();
        const phoneWa = normalizeWhatsApp(body.phone_wa ?? existing.phone_wa);
        if (!fullName || !phoneWa) {
          return sendError(res, 400, 'Nama dan nomor WhatsApp wajib diisi');
        }
        const gender = body.gender === 'P' ? 'P' : body.gender === 'L' ? 'L' : existing.gender;
        const packageId = body.package_id !== undefined ? (body.package_id ? Number(body.package_id) : null) : existing.package_id;
        const pkg = packageId ? db.prepare('SELECT * FROM packages WHERE id = ?').get(packageId) : null;
        const packageName = String(body.package_name ?? (pkg ? pkg.name : existing.package_name)).trim();
        const startDate = /^\d{4}-\d{2}-\d{2}$/.test(body.start_date || '') ? body.start_date : existing.start_date;
        const endDate = /^\d{4}-\d{2}-\d{2}$/.test(body.end_date || '') ? body.end_date : existing.end_date;
        const status = body.status === 'inactive' ? 'inactive' : body.status === 'active' ? 'active' : existing.status;
        const notes = String(body.notes ?? existing.notes).trim();

        let photoPath = existing.photo_path;
        if (body.remove_photo) {
          removePhotoIfExists(existing.photo_path);
          photoPath = '';
        } else if (body.photo_data_url) {
          const newPhoto = savePhotoDataUrl(body.photo_data_url, existing.member_code);
          removePhotoIfExists(existing.photo_path);
          photoPath = newPhoto;
        }

        db.prepare(`
          UPDATE members
          SET full_name = ?, phone_wa = ?, gender = ?, photo_path = ?,
              package_id = ?, package_name = ?, start_date = ?, end_date = ?,
              status = ?, notes = ?, updated_at = ?
          WHERE id = ?
        `).run(
          fullName,
          phoneWa,
          gender,
          photoPath,
          packageId,
          packageName,
          startDate,
          endDate,
          status,
          notes,
          localDateTimeStr(),
          memberId
        );

        return sendJson(res, 200, { ok: true, member: getMemberWithDetails(memberId) });
      }

      if (method === 'DELETE') {
        if (authUser.role !== 'admin') {
          return sendError(res, 403, 'Hanya admin yang dapat menghapus data member');
        }
        const existing = db.prepare('SELECT * FROM members WHERE id = ?').get(memberId);
        if (!existing) return sendError(res, 404, 'Member tidak ditemukan');
        removePhotoIfExists(existing.photo_path);
        db.prepare('DELETE FROM members WHERE id = ?').run(memberId);
        return sendJson(res, 200, { ok: true });
      }
    }

    // Attendance / QR Scan Check-in & Check-out
    if (pathname === '/api/attendance/scan' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawCode = String(body.code || '').trim();
      const mode = ['auto', 'checkin', 'checkout'].includes(body.mode) ? body.mode : 'auto';
      const scanMethod = String(body.scan_method || 'qr').trim();

      if (!rawCode) {
        return sendError(res, 400, 'Kode QR atau ID Member tidak boleh kosong');
      }

      const member = findMemberByCodeOrToken(rawCode);
      if (!member) {
        return sendJson(res, 404, {
          ok: false,
          code: 'NOT_FOUND',
          error: `Member dengan kode "${rawCode}" tidak ditemukan di sistem.`
        });
      }

      const now = localDateTimeStr();
      const openSession = member.open_session;
      let action = mode;
      if (mode === 'auto') {
        action = openSession ? 'checkout' : 'checkin';
      }

      if (action === 'checkin') {
        if (member.effective_status === 'inactive') {
          return sendJson(res, 403, {
            ok: false,
            code: 'INACTIVE',
            error: `Membership ${member.full_name} (${member.member_code}) sedang dinonaktifkan.`,
            member
          });
        }
        if (member.effective_status === 'expired') {
          return sendJson(res, 403, {
            ok: false,
            code: 'EXPIRED',
            error: `Membership ${member.full_name} (${member.member_code}) sudah EXPIRED sejak ${member.end_date}.`,
            member
          });
        }
        if (openSession) {
          return sendJson(res, 409, {
            ok: false,
            code: 'ALREADY_CHECKED_IN',
            error: `${member.full_name} sudah Check-in sejak ${openSession.check_in_at.slice(11, 16)} dan belum Check-out.`,
            member,
            open_session: openSession
          });
        }

        const insert = db
          .prepare(`
            INSERT INTO attendance_logs (member_id, check_in_at, scan_method, checked_in_by, note)
            VALUES (?, ?, ?, ?, ?)
          `)
          .run(member.id, now, scanMethod, authUser.username, '');

        const log = db.prepare('SELECT * FROM attendance_logs WHERE id = ?').get(insert.lastInsertRowid);
        return sendJson(res, 200, {
          ok: true,
          action: 'checkin',
          message: `CHECK-IN berhasil! Selamat latihan, ${member.full_name}.`,
          warning:
            member.effective_status === 'expiring'
              ? `Masa aktif tinggal ${member.days_left} hari lagi (habis ${member.end_date}).`
              : null,
          member: getMemberWithDetails(member.id),
          log
        });
      }

      // Check-out flow
      if (!openSession) {
        return sendJson(res, 409, {
          ok: false,
          code: 'NOT_CHECKED_IN',
          error: `${member.full_name} (${member.member_code}) belum tercatat Check-in saat ini.`,
          member
        });
      }

      const startDt = parseLocalDateTime(openSession.check_in_at);
      const endDt = parseLocalDateTime(now);
      const durationMinutes = Math.max(1, Math.round((endDt - startDt) / 60000));

      db.prepare(`
        UPDATE attendance_logs
        SET check_out_at = ?, duration_minutes = ?, checked_out_by = ?
        WHERE id = ?
      `).run(now, durationMinutes, authUser.username, openSession.id);

      const log = db.prepare('SELECT * FROM attendance_logs WHERE id = ?').get(openSession.id);
      return sendJson(res, 200, {
        ok: true,
        action: 'checkout',
        message: `CHECK-OUT berhasil! Sampai jumpa lagi, ${member.full_name} (durasi ${durationMinutes} menit).`,
        member: getMemberWithDetails(member.id),
        log
      });
    }

    const checkoutMatch = /^\/api\/attendance\/checkout\/(\d+)$/.exec(pathname);
    if (checkoutMatch && method === 'POST') {
      const logId = Number(checkoutMatch[1]);
      const log = db.prepare('SELECT * FROM attendance_logs WHERE id = ?').get(logId);
      if (!log) return sendError(res, 404, 'Log absensi tidak ditemukan');
      if (log.check_out_at) return sendError(res, 400, 'Sesi ini sudah check-out');

      const now = localDateTimeStr();
      const durationMinutes = Math.max(1, Math.round((parseLocalDateTime(now) - parseLocalDateTime(log.check_in_at)) / 60000));
      db.prepare('UPDATE attendance_logs SET check_out_at = ?, duration_minutes = ?, checked_out_by = ? WHERE id = ?').run(
        now,
        durationMinutes,
        authUser.username,
        logId
      );
      return sendJson(res, 200, { ok: true, log: db.prepare('SELECT * FROM attendance_logs WHERE id = ?').get(logId) });
    }

    if (pathname === '/api/attendance' && method === 'GET') {
      const dateFrom = urlObj.searchParams.get('date_from') || '';
      const dateTo = urlObj.searchParams.get('date_to') || '';
      const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();
      const status = urlObj.searchParams.get('status') || 'all';

      let query = `
        SELECT a.*, m.member_code, m.full_name, m.phone_wa, m.photo_path, m.package_name
        FROM attendance_logs a
        JOIN members m ON m.id = a.member_id
        WHERE 1=1
      `;
      const params = [];

      if (dateFrom) {
        query += ' AND substr(a.check_in_at, 1, 10) >= ?';
        params.push(dateFrom);
      }
      if (dateTo) {
        query += ' AND substr(a.check_in_at, 1, 10) <= ?';
        params.push(dateTo);
      }
      if (status === 'open') {
        query += ' AND a.check_out_at IS NULL';
      } else if (status === 'closed') {
        query += ' AND a.check_out_at IS NOT NULL';
      }
      query += ' ORDER BY a.id DESC LIMIT 300';

      let logs = db.prepare(query).all(...params);
      if (search) {
        logs = logs.filter(
          (l) =>
            l.full_name.toLowerCase().includes(search) ||
            l.member_code.toLowerCase().includes(search)
        );
      }
      return sendJson(res, 200, { ok: true, logs });
    }

    // Payments log
    if (pathname === '/api/payments' && method === 'GET') {
      const dateFrom = urlObj.searchParams.get('date_from') || '';
      const dateTo = urlObj.searchParams.get('date_to') || '';
      const search = (urlObj.searchParams.get('search') || '').trim().toLowerCase();

      let query = `
        SELECT p.*, m.member_code, m.full_name, m.phone_wa
        FROM payments p
        JOIN members m ON m.id = p.member_id
        WHERE 1=1
      `;
      const params = [];

      if (dateFrom) {
        query += ' AND substr(p.payment_date, 1, 10) >= ?';
        params.push(dateFrom);
      }
      if (dateTo) {
        query += ' AND substr(p.payment_date, 1, 10) <= ?';
        params.push(dateTo);
      }
      query += ' ORDER BY p.id DESC LIMIT 300';

      let payments = db.prepare(query).all(...params);
      if (search) {
        payments = payments.filter(
          (p) =>
            p.full_name.toLowerCase().includes(search) ||
            p.member_code.toLowerCase().includes(search) ||
            p.package_name.toLowerCase().includes(search)
        );
      }
      const totalAmount = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return sendJson(res, 200, { ok: true, payments, total_amount: totalAmount });
    }

    // Settings
    if (pathname === '/api/settings' && method === 'GET') {
      return sendJson(res, 200, { ok: true, settings: getAllSettings() });
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat mengubah pengaturan');
      const body = await readJsonBody(req);
      const allowedKeys = [
        'gym_name',
        'gym_tagline',
        'gym_address',
        'expiring_threshold_days',
        'wa_template_card',
        'wa_template_reminder'
      ];
      const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const k of allowedKeys) {
        if (body[k] !== undefined) {
          upsert.run(k, String(body[k]));
        }
      }
      return sendJson(res, 200, { ok: true, settings: getAllSettings() });
    }

    // Users (admin management)
    if (pathname === '/api/users' && method === 'GET') {
      if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat melihat daftar petugas');
      const users = db
        .prepare('SELECT id, username, full_name, role, is_active, created_at FROM users ORDER BY id ASC')
        .all();
      return sendJson(res, 200, { ok: true, users });
    }

    if (pathname === '/api/users' && method === 'POST') {
      if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat menambah petugas');
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const fullName = String(body.full_name || '').trim();
      const role = body.role === 'admin' ? 'admin' : 'resepsionis';
      const password = String(body.password || '');
      if (!/^[a-z0-9_.-]{3,30}$/.test(username) || !fullName || password.length < 4) {
        return sendError(res, 400, 'Username (3-30 huruf/angka), nama lengkap, dan password (min 4 karakter) wajib valid');
      }
      const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (exists) return sendError(res, 409, 'Username sudah digunakan');
      const resInsert = db
        .prepare('INSERT INTO users (username, full_name, role, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
        .run(username, fullName, role, hashPassword(password), localDateTimeStr());
      const created = db
        .prepare('SELECT id, username, full_name, role, is_active, created_at FROM users WHERE id = ?')
        .get(resInsert.lastInsertRowid);
      return sendJson(res, 201, { ok: true, user: created });
    }

    const userMatch = /^\/api\/users\/(\d+)$/.exec(pathname);
    if (userMatch && method === 'PUT') {
      if (authUser.role !== 'admin') return sendError(res, 403, 'Hanya admin yang dapat mengubah petugas');
      const targetId = Number(userMatch[1]);
      const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
      if (!existing) return sendError(res, 404, 'Petugas tidak ditemukan');
      const body = await readJsonBody(req);
      const fullName = String(body.full_name ?? existing.full_name).trim();
      const role = body.role === 'admin' ? 'admin' : body.role === 'resepsionis' ? 'resepsionis' : existing.role;
      const isActive = body.is_active === undefined ? existing.is_active : body.is_active ? 1 : 0;
      if (targetId === authUser.id && !isActive) {
        return sendError(res, 400, 'Tidak bisa menonaktifkan akun yang sedang login');
      }
      const passwordHash =
        body.password && String(body.password).length >= 4
          ? hashPassword(String(body.password))
          : existing.password_hash;

      db.prepare('UPDATE users SET full_name = ?, role = ?, is_active = ?, password_hash = ? WHERE id = ?').run(
        fullName,
        role,
        isActive,
        passwordHash,
        targetId
      );
      const updated = db
        .prepare('SELECT id, username, full_name, role, is_active, created_at FROM users WHERE id = ?')
        .get(targetId);
      return sendJson(res, 200, { ok: true, user: updated });
    }

    return sendError(res, 404, 'Endpoint tidak ditemukan');
  } catch (err) {
    console.error('[Server Error]', err);
    return sendError(res, 500, err.message || 'Terjadi kesalahan pada server');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`RayyFitness Digital Membership berjalan di http://localhost:${PORT}`);
});
